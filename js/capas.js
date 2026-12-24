/* ══════════════════════════════════════════════════════════════
   CAPAS — el botón Atrás y el foco del teclado.
   Una «capa» es todo lo que se abre sobre el inicio: la ficha, la Mesa,
   un panel a pantalla completa, los Ajustes, una tirada o un aviso.
     · Atrás (Android, o el del navegador) cierra la capa de encima, igual
       que su propio botón de volver; en el inicio, sale de la app.
     · Lo que queda tapado se marca `inert`: ni el tabulador ni un lector
       de pantalla llegan a lo que no se ve.
══════════════════════════════════════════════════════════════ */
(function capas() {
  const $ = id => document.getElementById(id);
  const panelDeEncima = () => [...document.querySelectorAll('.fs-panel.fs-open')].pop() || null;

  /** Función que cierra la capa de encima, o null si solo está el inicio. */
  function cierreDeEncima() {
    const aviso = [...document.querySelectorAll('.ui-confirm-overlay .ui-confirm-btn.cancel')].pop();
    if (aviso) return () => aviso.click();
    if ($('crop_modal')?.open) return () => app.cancelCrop();
    if ($('settings_modal')?.open) return () => app.closeSettings();
    if ($('sdial_menu')?.classList.contains('open')) return () => app.toggleDial();
    if ($('dice-overlay')?.classList.contains('active')) return () => app.closeDiceOverlay();
    const panel = panelDeEncima();
    if (panel) return () => panel.querySelector('.fs-hdr-back')?.click();
    if (!$('app-screen').classList.contains('hidden')) return () => app.goHome();
    return null;
  }

  /* ── Atrás ─────────────────────────────────────────────────────
     Mientras haya algo abierto se guarda UNA entrada de más en el
     historial. Atrás la gasta y cierra una capa; si queda otra, se repone.
     Si se cierra todo con los botones de la app, la entrada se retira. */
  let guardia = !!history.state?.ssdCapa;
  let retirando = false;
  function sincronizarAtras() {
    if (retirando) return;
    const abierta = !!cierreDeEncima();
    if (abierta && !guardia) { history.pushState({ ssdCapa: 1 }, ''); guardia = true; }
    else if (!abierta && guardia) { guardia = false; retirando = true; history.back(); }
  }
  window.addEventListener('popstate', () => {
    if (retirando) { retirando = false; sincronizarAtras(); return; }
    if (!guardia) return;
    guardia = false;
    const cerrar = cierreDeEncima();
    if (cerrar) cerrar();
    setTimeout(sincronizarAtras, 0);
  });

  /* ── Foco ──────────────────────────────────────────────────── */
  const abridores = [];          // quién abrió cada panel, para devolverle el foco
  let panelAntes = null, appAntes = false;
  function sincronizarFoco() {
    const home = $('home-screen'), ficha = $('app-screen');
    const panel = panelDeEncima(), enApp = !ficha.classList.contains('hidden');
    const activo = document.activeElement;
    if (panel && panel !== panelAntes && !abridores.some(a => a.panel === panel)) abridores.push({ panel, desde: activo });
    home.inert = !!panel || enApp;
    ficha.inert = !!panel || !enApp;
    document.querySelectorAll('.fs-panel').forEach(p => { p.inert = p !== panel; });
    // Lo plegado tampoco: el menú del engranaje, las opciones de Ventaja y la
    // hoja de tiradas siguen en la página aunque no se vean.
    const cerrado = (id, cls) => !$(id)?.classList.contains(cls);
    if ($('sdial_menu')) $('sdial_menu').inert = cerrado('sdial_menu', 'open');
    if ($('dice-overlay')) $('dice-overlay').inert = cerrado('dice-overlay', 'active');
    document.querySelectorAll('#adv_fab .adv-opt').forEach(o => { o.inert = cerrado('adv_fab', 'open'); });
    if (panel !== panelAntes) {
      const cerrados = abridores.filter(a => !a.panel.classList.contains('fs-open'));
      cerrados.forEach(a => abridores.splice(abridores.indexOf(a), 1));
      const vuelve = cerrados[0]?.desde;
      if (cerrados.length && vuelve?.isConnected && !vuelve.closest('[inert]')) vuelve.focus({ preventScroll: true });
      else if (panel) panel.querySelector('.fs-hdr-back')?.focus({ preventScroll: true });
    } else if (enApp && !appAntes && !panel) {
      ficha.querySelector('.app-hdr-back')?.focus({ preventScroll: true });
    }
    panelAntes = panel; appAntes = enApp;
  }

  function vigilar() {
    const obs = new MutationObserver(() => { sincronizarFoco(); sincronizarAtras(); });
    [$('home-screen'), $('app-screen'), $('dice-overlay'), $('sdial_menu'), $('adv_fab'), ...document.querySelectorAll('.fs-panel')]
      .forEach(e => e && obs.observe(e, { attributes: true, attributeFilter: ['class'] }));
    [$('settings_modal'), $('crop_modal')]
      .forEach(e => e && obs.observe(e, { attributes: true, attributeFilter: ['open'], childList: true }));
    obs.observe(document.body, { childList: true });   // los avisos se añaden al final del body
    sincronizarFoco(); sincronizarAtras();
  }
  vigilar();

  /* ── Zoom ──────────────────────────────────────────────────────
     En iOS, `maximum-scale` evita que la página salte al tocar un campo y
     no impide el pellizco; en Android sí lo impide, así que solo se pone
     en iOS. Con la página ampliada, deslizar mueve la vista. */
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) { const m = document.querySelector('meta[name="viewport"]'); if (m) m.content += ', maximum-scale=1.0'; }
  window.visualViewport?.addEventListener('resize', () =>
    document.documentElement.classList.toggle('con-zoom', window.visualViewport.scale > 1.02));
})();
