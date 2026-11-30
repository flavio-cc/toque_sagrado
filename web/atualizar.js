// Atualização dentro do app: a pessoa atualiza sem precisar abrir a loja.
// Android: atualização da Google Play dentro do app (plugin @capawesome/capacitor-app-update). A Play mostra uma janelinha
//   "Atualizar?", baixa a versão nova enquanto a pessoa usa o app e, quando termina, mostramos "Reiniciar agora".
//   Só funciona em app instalado pela Play (no APK de teste a Play responde que não há atualização).
// iPhone: a Apple não deixa instalar por dentro do app. Mostramos "Nova versão disponível" com um botão que abre a
//   página do app na App Store (precisa do APP_STORE_ID abaixo).
// No navegador não faz nada.
(function () {
  "use strict";

  var Cap = window.Capacitor;
  var nativo = !!(Cap && Cap.isNativePlatform && Cap.isNativePlatform());
  var plataforma = nativo && Cap.getPlatform ? Cap.getPlatform() : "web";
  var AU = nativo && Cap.Plugins.AppUpdate;
  // ID numérico do app na App Store (App Store Connect > Informações do app > Apple ID). Vazio = sem aviso no iPhone.
  var APP_STORE_ID = "6830687000";
  var CHAVE = "toque-atualizar";
  var INTERVALO = 6 * 3600 * 1000;        // ao voltar para o app, procura de novo se passaram 6 horas
  var ESPERA_RECUSA = 3 * 86400 * 1000;   // se a pessoa disse "agora não", só pergunta de novo em 3 dias
  // códigos do plugin
  var DISPONIVEL = 2, EM_ANDAMENTO = 3, BAIXADA = 11, OK = 0, CANCELADA = 1;

  var pref = { ultima: 0, recusada: "", quando: 0 };
  try { pref = Object.assign(pref, JSON.parse(localStorage.getItem(CHAVE)) || {}); } catch (e) { /* sem armazenamento */ }
  function guardar() {
    try { localStorage.setItem(CHAVE, JSON.stringify(pref)); } catch (e) { /* sem armazenamento */ }
  }

  var avisar = function () {};   // app.js troca por quem mostra a folha
  var baixando = false, ouvindo = false;

  // "1.0.48" > "1.0.47"
  function maior(a, b) {
    var x = String(a || "").split("."), y = String(b || "").split(".");
    for (var i = 0; i < Math.max(x.length, y.length); i++) {
      var d = (parseInt(x[i], 10) || 0) - (parseInt(y[i], 10) || 0);
      if (d) return d > 0;
    }
    return false;
  }
  function recusouHaPouco(versao) {
    return pref.recusada === String(versao) && Date.now() - pref.quando < ESPERA_RECUSA;
  }
  function recusar(versao) {
    pref.recusada = String(versao); pref.quando = Date.now(); guardar();
  }

  function ouvirDownload() {
    if (ouvindo || !AU.addListener) return;
    ouvindo = true;
    AU.addListener("onFlexibleUpdateStateChange", function (s) {
      if (s && s.installStatus === BAIXADA) { baixando = false; avisar({ estado: "pronta" }); }
      else if (s && s.installStatus > 3 && s.installStatus !== BAIXADA) baixando = false;   // falhou ou cancelou
    });
  }

  // Android: pede à Play para baixar por trás. A Play mostra a própria janela de confirmação.
  function baixarAndroid(info) {
    ouvirDownload();
    var codigo = String(info.availableVersionCode || "");
    if (!info.flexibleUpdateAllowed && info.immediateUpdateAllowed) {
      // a Play só permite a atualização em tela cheia: ela cuida de tudo e reinicia o app
      return AU.performImmediateUpdate().then(function (r) {
        if (r && r.code === CANCELADA) recusar(codigo);
        return { estado: r && r.code === OK ? "baixando" : "recusada" };
      });
    }
    return AU.startFlexibleUpdate().then(function (r) {
      if (r && r.code === OK) { baixando = true; return { estado: "baixando" }; }
      if (r && r.code === CANCELADA) recusar(codigo);
      return { estado: "recusada" };
    });
  }

  function verificarAndroid(manual) {
    return AU.getAppUpdateInfo().then(function (info) {
      if (info.installStatus === BAIXADA) return { estado: "pronta" };
      if (info.updateAvailability === EM_ANDAMENTO || baixando) return { estado: "baixando" };
      if (info.updateAvailability !== DISPONIVEL) return { estado: "atual" };
      if (!manual && recusouHaPouco(info.availableVersionCode)) return { estado: "recusada" };
      return baixarAndroid(info);
    });
  }

  function verificarIos(manual) {
    if (!APP_STORE_ID) return Promise.resolve({ estado: "atual" });
    return AU.getAppUpdateInfo().then(function (info) {
      var nova = info.availableVersionName;
      if (!maior(nova, window.VERSAO || info.currentVersionName)) return { estado: "atual" };
      if (!manual && recusouHaPouco(nova)) return { estado: "recusada" };
      return { estado: "disponivel", versao: nova };
    }, function () {
      // a App Store só responde depois que o app está publicado; até lá (e na revisão da Apple) conta como "em dia"
      return { estado: "atual" };
    });
  }

  // Procura atualização. manual = a pessoa tocou em "Procurar atualização" (ignora o intervalo e a recusa).
  // Responde { estado: "atual" | "disponivel" | "baixando" | "pronta" | "recusada" | "navegador" | "erro", versao }
  function verificar(manual) {
    if (!AU) return Promise.resolve({ estado: "navegador" });
    pref.ultima = Date.now(); guardar();
    var p = plataforma === "android" ? verificarAndroid(manual) : verificarIos(manual);
    return p.catch(function (e) { return { estado: "erro", motivo: e && e.message }; }).then(function (r) {
      // sozinho, só aparece na tela quando há algo a fazer
      if (!manual && (r.estado === "pronta" || r.estado === "disponivel")) avisar(r);
      return r;
    });
  }

  // Android: instala a versão já baixada (o app fecha e abre de novo na versão nova)
  function instalar() {
    if (!AU) return Promise.resolve();
    return AU.completeFlexibleUpdate();
  }
  // iPhone: abre a página do app na App Store
  function abrirLoja() {
    if (!AU) return Promise.resolve();
    return AU.openAppStore(plataforma === "ios" ? { appId: APP_STORE_ID } : {});
  }

  window.ATUALIZAR = {
    nativo: nativo,
    plataforma: plataforma,
    // o botão "Procurar atualização" só aparece onde funciona
    disponivel: !!AU && (plataforma === "android" || !!APP_STORE_ID),
    verificar: verificar,
    instalar: instalar,
    abrirLoja: abrirLoja,
    recusar: recusar,
    aoAvisar: function (f) { avisar = f; },
    // ao voltar para o app (estava em segundo plano): procura de novo só se já passou o INTERVALO
    aoVoltar: function () { return Date.now() - pref.ultima < INTERVALO ? Promise.resolve({ estado: "cedo" }) : verificar(false); }
  };
})();
