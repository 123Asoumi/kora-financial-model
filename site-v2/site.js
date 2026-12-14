  const entete = document.getElementById('entete');
  const racine = document.documentElement;

  // Bascule Particulier / Entreprise : change le contenu de toute la page.
  // Sur une page faite pour un seul public, l'autre choix mène à la page équivalente.
  const boutonsPublic = document.querySelectorAll('.bascule [data-public]');
  const pagePublic = document.body.dataset.pagePublic, equivalent = document.body.dataset.equivalent;
  function choisirPublic(p) {
    racine.dataset.public = p;
    boutonsPublic.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.public === p)));
    try { localStorage.setItem('kora-public', p); } catch (e) {}
  }
  boutonsPublic.forEach(b => b.addEventListener('click', () => {
    choisirPublic(b.dataset.public);
    if (pagePublic && equivalent && b.dataset.public !== pagePublic) location.href = equivalent;
  }));
  if (pagePublic) choisirPublic(pagePublic);
  else try { const p = localStorage.getItem('kora-public'); choisirPublic(p === 'entreprise' ? 'entreprise' : 'particulier'); } catch (e) {}

  // Menu déroulant « Pour qui »
  const deroule = document.getElementById('deroule');
  const btDeroule = deroule.querySelector('button');
  const burger = document.getElementById('burger');
  function fermerMenu() { deroule.removeAttribute('data-ouvert'); btDeroule.setAttribute('aria-expanded', 'false'); }
  function fermerBurger() { entete.removeAttribute('data-menu'); burger.setAttribute('aria-expanded', 'false'); }
  btDeroule.addEventListener('click', e => {
    e.stopPropagation();
    const ouvert = deroule.toggleAttribute('data-ouvert');
    btDeroule.setAttribute('aria-expanded', String(ouvert));
  });
  document.addEventListener('click', e => { fermerMenu(); if (!e.target.closest('#menu-principal')) fermerBurger(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { fermerMenu(); fermerBurger(); } });
  deroule.querySelectorAll('[data-aller]').forEach(a => a.addEventListener('click', () => { choisirPublic(a.dataset.aller); fermerMenu(); }));

  // Menu sur téléphone
  burger.addEventListener('click', e => {
    e.stopPropagation();
    const ouvert = entete.toggleAttribute('data-menu');
    burger.setAttribute('aria-expanded', String(ouvert));
  });
  document.querySelectorAll('#menu-principal a').forEach(a => a.addEventListener('click', fermerBurger));

  // En-tête transparent sur l'accueil, fond clair au défilement
  const majEntete = () => entete.classList.toggle('defile', window.scrollY > 20);
  window.addEventListener('scroll', majEntete, { passive: true }); majEntete();

  // Sélecteur Pro / Premium des pass (page Pass)
  const sectionPass = document.getElementById('pass');
  if (sectionPass) {
    const boutonsFamille = sectionPass.querySelectorAll('button[data-famille]');
    boutonsFamille.forEach(b => b.addEventListener('click', () => {
      sectionPass.dataset.famille = b.dataset.famille;
      boutonsFamille.forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    }));
    // « Plus de pass »
    const btPlus = document.getElementById('bt-plus-pass'), autres = document.getElementById('autres-pass');
    btPlus.addEventListener('click', () => {
      const ouvrir = autres.hidden;
      autres.hidden = !ouvrir;
      btPlus.setAttribute('aria-expanded', String(ouvrir));
      btPlus.textContent = ouvrir ? 'Moins de pass' : 'Plus de pass';
    });
  }

  // Formulaires : vérification sur place, sans envoi réel pour l'instant
  const telOk = v => v.replace(/[\s.\-]/g, '').replace(/^(\+|00)229/, '').match(/^\d{8,10}$/);
  document.querySelectorAll('form.formulaire').forEach(form => {
    form.addEventListener('submit', e => {
      e.preventDefault();
      let premier = null;
      form.querySelectorAll('[required]').forEach(ch => {
        const err = document.getElementById(ch.id + '-err');
        let msg = '';
        if (!ch.value.trim()) msg = ch.tagName === 'SELECT' ? 'Choisissez une option.' : 'Ce champ est obligatoire.';
        else if (ch.type === 'tel' && !telOk(ch.value)) msg = 'Numéro invalide : 8 à 10 chiffres, avec ou sans +229.';
        ch.setAttribute('aria-invalid', String(!!msg));
        if (err) err.textContent = msg;
        if (msg && !premier) premier = ch;
      });
      const statut = form.querySelector('.statut');
      if (premier) { statut.hidden = true; premier.focus(); return; }
      statut.hidden = false;
      statut.textContent = form.id === 'form-particulier'
        ? "Merci ! Les préinscriptions en ligne ouvrent très bientôt : ta demande n'a pas encore été envoyée."
        : "Merci ! Les demandes en ligne ouvrent très bientôt : votre demande n'a pas encore été envoyée.";
    });
  });

  // Effet points : grille discrète qui ondule, puis grossit, s'éclaire et s'écarte autour du curseur ou du doigt
  (() => {
    const calme = matchMedia('(prefers-reduced-motion: reduce)').matches || (navigator.connection && navigator.connection.saveData);
    document.querySelectorAll('canvas[data-points]').forEach((cv) => {
      const ctx = cv.getContext('2d'), zone = cv.parentElement, coul = cv.dataset.points;
      const PAS = 26, R = 1.4, RAYON = 150, BASE = zone.classList.contains('final') ? .22 : .16;
      let w = 0, h = 0, pts = [], souris = { x: -1e4, y: -1e4 }, force = 0, visible = false, boucle = 0;
      const dessine = (t) => {
        ctx.clearRect(0, 0, w, h); ctx.fillStyle = coul;
        for (const p of pts) {
          const vx = p.x - souris.x, vy = p.y - souris.y, d = Math.hypot(vx, vy);
          const k = d < RAYON ? (1 - d / RAYON) ** 2 * force : 0;
          const onde = calme ? 0 : Math.sin(t / 1400 + p.x / 140 + p.y / 180) * .5 + .5;
          const cx = d ? (vx / d) * k * 14 : 0, cy = d ? (vy / d) * k * 14 : 0;
          p.ox += (cx - p.ox) * .18; p.oy += (cy - p.oy) * .18;
          ctx.globalAlpha = BASE + onde * .08 + k * .75;
          ctx.beginPath(); ctx.arc(p.x + p.ox, p.y + p.oy, R + k * 2.2, 0, 2 * Math.PI); ctx.fill();
        }
        ctx.globalAlpha = 1;
      };
      const taille = () => {
        const dpr = Math.min(devicePixelRatio || 1, 2); w = zone.clientWidth; h = zone.clientHeight;
        cv.width = w * dpr; cv.height = h * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        pts = [];
        const dx = (w % PAS) / 2 + PAS / 2, dy = (h % PAS) / 2 + PAS / 2;
        for (let y = dy; y < h; y += PAS) for (let x = dx; x < w; x += PAS) pts.push({ x, y, ox: 0, oy: 0 });
        dessine(performance.now());
      };
      const tourne = (t) => {
        force += ((souris.x > -1e3 ? 1 : 0) - force) * .08;
        dessine(t); boucle = visible && !calme ? requestAnimationFrame(tourne) : 0;
      };
      const lance = () => { if (!boucle && visible && !calme) boucle = requestAnimationFrame(tourne); };
      zone.addEventListener('pointermove', (e) => { const r = zone.getBoundingClientRect(); souris = { x: e.clientX - r.left, y: e.clientY - r.top }; lance(); }, { passive: true });
      zone.addEventListener('pointerleave', () => { souris = { x: -1e4, y: -1e4 }; });
      new IntersectionObserver(([e]) => { visible = e.isIntersecting; lance(); }).observe(zone);
      new ResizeObserver(taille).observe(zone);
    });
  })();
