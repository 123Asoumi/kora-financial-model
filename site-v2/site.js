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
    // Fiches des modèles. Prix publics relevés en décembre 2026, convertis à 1 $ ≈ 604,3 F.
    // Taxes subies depuis le Bénin : TVA de 18 % + environ 3 % de frais de carte bancaire internationale, soit environ +21 %.
    const TAXES = "TVA de 18\u00a0% et frais de carte bancaire internationale compris.";
    const API_STD = ['4 $ / 20 $', "Par million de jetons, en lecture / en écriture : environ 2 900 F / 14 600 F avec les taxes. Facturé à l'usage, avec une carte bancaire et des compétences techniques."];
    const API_PREMIUM = ['8 $ / 40 $', "Par million de jetons, en lecture / en écriture : environ 5 800 F / 29 200 F avec les taxes. Facturé à l'usage, avec une carte bancaire et des compétences techniques."];
    const FICHES = {
      opus: { nom: 'Claude Opus 5.5', logo: 'logos/claude.svg', badge: 'Pass Pro',
        desc: "Le modèle polyvalent de tous les jours : exposés, cours, mails, CV, analyse de documents et code. Des réponses soignées et fiables pour l'essentiel de tes besoins.",
        officiel: ['20 $ / mois', "Abonnement Claude Pro : environ 14 600 F par mois. " + TAXES], api: API_STD, gt5: ['Dès 100 F', "3 messages pendant 24 h, en Mobile Money. Le même modèle, par son service officiel."] },
      gemini: { nom: 'Gemini 4 Argon', logo: 'logos/gemini.svg', badge: 'Pass Pro',
        desc: "Rapide et efficace pour les questions du quotidien : recherches, résumés, traductions, idées. C'est le modèle qui te donne le plus de messages par pass.",
        officiel: ['19,99 $ / mois', "Abonnement Google AI Pro : environ 14 600 F par mois. " + TAXES], api: API_STD, gt5: ['Dès 100 F', "5 messages pendant 24 h, en Mobile Money. Le même modèle, par son service officiel."] },
      fable: { nom: 'Claude Fable 5.2', logo: 'logos/claude.svg', badge: 'Pass Premium',
        desc: "Pour les demandes exigeantes : gros travaux, raisonnements longs, mémoires, code complexe. Le modèle à choisir quand la qualité compte plus que le volume.",
        officiel: ['100 $ / mois', "Abonnement Claude Max, le premier qui l'inclut : environ 73 100 F par mois. " + TAXES], api: API_PREMIUM, gt5: ['Dès 100 F', "2 messages pendant 24 h, en Mobile Money. Le même modèle, par son service officiel."] },
      gpt: { nom: 'GPT-6.3 Astra', logo: 'logos/openai.svg', badge: 'Pass Premium',
        desc: "Un des modèles les plus avancés, pour les analyses poussées, la rédaction longue et le code. Pour les travaux où tu veux le meilleur résultat possible.",
        officiel: ['20 $ / mois', "Abonnement ChatGPT Plus : environ 14 600 F par mois. " + TAXES], api: API_PREMIUM, gt5: ['Dès 100 F', "2 messages pendant 24 h, en Mobile Money. Le même modèle, par son service officiel."] },
      kora: { nom: 'KORA.lite', logo: 'logos/kora.webp', badge: 'Gratuit',
        desc: "Notre propre modèle anti-arnaque, 3e au GPU Challenge Epitech Bénin. Il lit un SMS, un message WhatsApp ou une capture d'écran et te dit si c'est une arnaque ; sur Android, il écoute même un appel en haut-parleur. Il explique pourquoi c'est suspect et quoi faire, en français, et lit sa réponse à voix haute en fon. Il sert à vérifier avant d'envoyer ton argent, pas après : faux prêt, faux gain, faux agent, faux code de retrait.",
        officiel: ['—', "Il n'existe nulle part ailleurs : c'est le modèle de GT5."],
        gt5: ['0 F', "Gratuit : pas de pass, pas d'abonnement, pas de carte bancaire, en usage raisonnable. Et quand ton pass est fini, il prend le relais en débit réduit, gratuitement."] }
    };
    const fiche = document.getElementById('fiche-modele'), hero = roue.closest('.hero');
    function montrerFiche(cle) {
      const d = FICHES[cle]; if (!fiche || !d) return;
      fiche.querySelector('.fiche-tete img').src = d.logo;
      fiche.querySelector('.badge').textContent = d.badge;
      fiche.querySelector('h2').textContent = d.nom;
      fiche.querySelector('.fiche-desc').textContent = d.desc;
      fiche.querySelector('.ailleurs b').textContent = d.officiel[0];
      fiche.querySelector('.ailleurs small').textContent = d.officiel[1];
      const api = fiche.querySelector('.api');
      api.hidden = !d.api;
      if (d.api) { api.querySelector('b').textContent = d.api[0]; api.querySelector('small').textContent = d.api[1]; }
      const bt = fiche.querySelector('.bt');
      bt.href = cle === 'kora' ? 'https://kora-0-01.vercel.app' : 'pass.html#pass';
      bt.textContent = cle === 'kora' ? 'Essayer KORA' : 'Voir les pass';
      fiche.querySelector('.chez-nous b').textContent = d.gt5[0];
      fiche.querySelector('.chez-nous small').textContent = d.gt5[1];
      fiche.hidden = false; fiche.style.animation = 'none'; fiche.offsetHeight; fiche.style.animation = '';
      hero.classList.add('fiche-ouverte');
    }
    if (fiche) fiche.querySelector('.fermer').addEventListener('click', () => fermer());
    function fermer() {
      if (fiche) { fiche.hidden = true; hero.classList.remove('fiche-ouverte'); }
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
      montrerFiche(carte.dataset.modele);
    }));
    document.addEventListener('click', e => { if (!e.target.closest('.carte-ia, .fiche-modele')) fermer(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') fermer(); });
  })();

  // Page KORA : Korachoupi, la mascotte 3D (mascotte/korachoupi.html), remplace son image dès son premier rendu
  (() => {
    const hote = document.querySelector('[data-kora-3d]');
    if (!hote) return;
    const f = hote.querySelector('iframe'); // déjà dans la page : elle commence à charger dès l'arrivée
    let lancee = false;
    function prete() {
      if (lancee) return; lancee = true;
      // On la laisse tourner un instant en coulisse (les premières images 3D sont saccadées),
      // puis elle remplace l'image en fondu et salue.
      setTimeout(() => {
        hote.classList.add('vivante');
        setTimeout(() => f.contentWindow.postMessage({ kora: { emotion: 'joyeux', gratter: true } }, '*'), 500);
      }, 700);
    }
    addEventListener('message', e => { if (e.source === f.contentWindow && e.data && e.data.korachoupi === 'pret') prete(); });
    // au cas où elle aurait été prête avant ce script (page en cache)
    const deja = () => { try { if (f.contentWindow.__rendu) prete(); } catch (_) {} };
    deja(); f.addEventListener('load', () => setTimeout(deja, 300));
  })();

