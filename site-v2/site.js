  const entete = document.getElementById('entete');

  // Menu sur téléphone
  const burger = document.getElementById('burger');
  function fermerBurger() { entete.removeAttribute('data-menu'); burger.setAttribute('aria-expanded', 'false'); }
  document.addEventListener('click', e => { if (!e.target.closest('#menu-principal')) fermerBurger(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') fermerBurger(); });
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

  // Roue de l'accueil : un clic sur une carte l'agrandit, arrête la roue et écarte les voisines
  (() => {
    const roue = document.querySelector('.roue');
    if (!roue) return;
    const cartes = [...roue.querySelectorAll('.carte-ia')];
    const n = cartes.length;
    function fermer() {
      roue.classList.remove('arret');
      cartes.forEach(c => { c.classList.remove('ouverte'); c.style.removeProperty('--ecart'); c.style.removeProperty('--redresse'); });
    }
    cartes.forEach((carte, k) => carte.addEventListener('click', e => {
      e.stopPropagation();
      if (carte.classList.contains('ouverte')) { fermer(); return; }
      roue.classList.add('arret');
      // angle actuel de la roue, pour redresser la carte ouverte
      const m = new DOMMatrix(getComputedStyle(roue).transform);
      const angle = Math.atan2(m.m12, m.m22) * 180 / Math.PI;
      cartes.forEach((c, j) => {
        c.style.setProperty('--redresse', j === k ? (-(angle + k * 36) % 360 + 540) % 360 - 180 + 'deg' : '0deg');
        let d = ((j - k) % n + n) % n; if (d > n / 2) d -= n;
        c.classList.toggle('ouverte', d === 0);
        const ecart = d === 0 ? 0 : Math.sign(d) * (Math.abs(d) === 1 ? 14 : Math.abs(d) === 2 ? 8 : 4);
        c.style.setProperty('--ecart', ecart + 'deg');
      });
    }));
    document.addEventListener('click', e => { if (!e.target.closest('.carte-ia')) fermer(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') fermer(); });
  })();

  // Page KORA : Korachoupi, la mascotte 3D (mascotte/korachoupi.html), remplace son image dès son premier rendu
  (() => {
    const hote = document.querySelector('[data-kora-3d]');
    if (!hote) return;
    const f = document.createElement('iframe');
    f.title = 'Korachoupi, la mascotte de KORA'; f.tabIndex = -1; f.setAttribute('aria-hidden', 'true'); f.setAttribute('allowtransparency', 'true');
    f.src = 'mascotte/korachoupi.html?embed&fond=transparent';
    hote.append(f);
    addEventListener('message', e => {
      if (e.source === f.contentWindow && e.data && e.data.korachoupi === 'pret') {
        hote.classList.add('pret');
        // elle salue en arrivant
        setTimeout(() => f.contentWindow.postMessage({ kora: { emotion: 'joyeux', gratter: true } }, '*'), 400);
      }
    });
  })();

