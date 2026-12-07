// Moteur du budget : lecture de l'export bancaire (CSV ou zip), classement des opérations et calcul des tableaux.
// Fonctionne dans le navigateur (window.Moteur) et sous Node (module.exports) pour les tests.
(function (root) {
  const r2 = (x) => Math.round(x * 100) / 100;
  const norm = (s) => String(s || '').replace(/[\s  ]+/g, ' ').trim();
  const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
  const moisNom = (k) => MOIS[Number(k.slice(5, 7)) - 1];
  const moisLabel = (k) => moisNom(k) + ' ' + k.slice(0, 4);
  const moisDecale = (k, n) => { const d = new Date(Date.UTC(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const fr2 = (v) => Number(v).toFixed(2).replace('.', ',');
  const jourDe = (iso) => Number(iso.slice(8, 10));
  const frDate = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);

  // Postes possibles, par catégorie (les postes budgétés viennent des montants de référence)
  const POSTES_FIXES = {
    'Revenus': ['Salaire', 'CAF', 'Action Logement'],
    'Exceptionnel': ['Virements de proches', 'Cadeaux reçus'],
    'Interne': ['Mouvements internes', 'Virement d’épargne'],
    'Hors budget': ['Voyages', 'Anciens abonnements'],
    'Exclu': ['Non suivis'],
    'Non classé': ['Non classé']
  };
  const TYPE_BLOC = { 'Charge fixe': 'Charges fixes', 'Charge variable': 'Charges variables', 'Loisir': 'Loisirs', 'Enveloppe annuelle': 'Enveloppes' };
  // Postes proposés : les fixes, ceux des montants de référence, puis ceux déjà utilisés dans les données
  function postes(bundle) {
    const out = {};
    ['Revenus', 'Charges fixes', 'Charges variables', 'Loisirs', 'Enveloppes', 'Exceptionnel', 'Interne', 'Hors budget', 'Non classé'].forEach((b) => { out[b] = (POSTES_FIXES[b] || []).slice(); });
    const ajoute = (b, p) => { if (out[b] && p && !out[b].includes(p)) out[b].push(p); };
    bundle.references.forEach((r) => ajoute(TYPE_BLOC[r.type], r.poste));
    (bundle.regles_auto || []).concat(bundle.operations || []).forEach((o) => ajoute(o.bloc, o.poste));
    return out;
  }

  // ---------- Lecture du CSV ----------
  function parseCSV(text) {
    text = text.replace(/^﻿/, '');
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true;
      else if (c === ';') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.length > 1 || r[0]);
  }
  const montant = (s) => Number(String(s).replace(/[\s  ]/g, '').replace(',', '.'));

  // Renvoie [{date, libelle, montant, cat}] depuis l'export bancaire
  function lireExport(text) {
    const rows = parseCSV(text);
    if (rows.length < 2) throw new Error('Fichier vide.');
    const h = rows[0].map((x) => norm(x).toLowerCase());
    const col = (test, def) => { const i = h.findIndex(test); return i >= 0 ? i : def; };
    const iDate = col((x) => x.startsWith('date op'), 0);
    const iLib = col((x) => x === 'libellé' || x === 'libelle', 2);
    const iCat = col((x) => x === 'catégorie' || x === 'categorie', 4);
    const iMt = col((x) => x === 'montant', col((x) => x === 'solde', 6));
    // Solde du compte après l'opération : la dernière colonne « Solde » quand elle n'est pas celle du montant
    const iSolde = h.lastIndexOf('solde') !== iMt ? h.lastIndexOf('solde') : -1;
    if (!/^date op/.test(h[iDate] || '')) throw new Error('Ce fichier ne ressemble pas à un export de la banque.');
    const ops = [];
    rows.slice(1).forEach((r) => {
      let d = norm(r[iDate]);
      if (/^\d\d\/\d\d\/\d{4}$/.test(d)) d = d.slice(6) + '-' + d.slice(3, 5) + '-' + d.slice(0, 2);
      const m = montant(r[iMt]);
      if (!/^\d{4}-\d\d-\d\d$/.test(d) || !isFinite(m)) return;
      const so = iSolde >= 0 && norm(r[iSolde]) !== '' ? montant(r[iSolde]) : NaN;
      ops.push({ date: d, libelle: norm(r[iLib]), montant: r2(m), cat: norm(r[iCat]), solde: isFinite(so) ? r2(so) : null });
    });
    if (!ops.length) throw new Error('Aucune opération lisible dans ce fichier.');
    return ops;
  }

  // ---------- Classement ----------
  function marchand(lib) {
    const l = norm(lib).toUpperCase();
    let m = l.match(/^(?:CARTE|AVOIR) \d\d\/\d\d\/\d\d (.*?)(?: \d+,\d+ [A-Z]{3})?(?: CB\*\d+)?$/);
    if (m) return m[1].replace(/ \d+,\d+ [A-Z]{3}$/, '');
    m = l.match(/^(PRLV SEPA|VIR SEPA|VIR INST|VIR) ?(.*)$/);
    if (m) return m[1] + ' ' + m[2].slice(0, 30);
    if (/^RETRAIT DAB/.test(l)) return 'RETRAIT DAB';
    return l.slice(0, 30);
  }

  // Nom lisible : « CARTE 03/11/26 BOULANGERIE DU PORT CB*1234 » → « Boulangerie Du Port »
  function nomLisible(lib) {
    const l = norm(lib);
    if (/^RETRAIT DAB/i.test(l)) return 'Retrait d’espèces';
    const c = l.match(/^(?:CARTE|AVOIR) (?:\d\d\/\d\d\/\d\d )?(.*?)(?: \d+,\d+ [A-Z]{3})?(?: CB\*\d+)?$/i);
    let t = c ? c[1] : l.replace(/^(PRLV SEPA|VIR SEPA|VIR INST|VIR)\s*/i, '');
    t = t.replace(/^\*/, '').replace(/ \d+$/, '').replace(/\s{2,}/g, ' ');
    return t.toLowerCase().replace(/(^|[\s\-'’.*(])([a-zà-ÿ])/g, (a, b, d) => b + d.toUpperCase()).slice(0, 40);
  }
  // Nom court pour les listes : des mots entiers, 20 caractères au plus (le libellé complet reste dans la fiche)
  function nomCourt(lib, max) {
    const n = max || 20, mots = nomLisible(lib).split(' ');
    let s = mots[0].slice(0, n);
    for (let i = 1; i < mots.length && (s + ' ' + mots[i]).length <= n; i++) s += ' ' + mots[i];
    return s;
  }
  // Euros entiers dont la somme tombe juste : le total est l'arrondi de la somme, l'écart va aux plus grosses décimales
  function entiers(vals) {
    const bas = vals.map((x) => Math.floor(x + 1e-9));
    let manque = Math.round(vals.reduce((s, x) => s + x, 0)) - bas.reduce((s, x) => s + x, 0);
    const ordre = vals.map((x, i) => [x - bas[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
    for (let k = 0; manque > 0 && k < ordre.length; k++, manque--) bas[ordre[k][1]]++;
    return bas;
  }

  // Migration, une seule fois : avant le passage au mois civil, un envoi vers l'épargne fait du 1er au 10 comptait pour le mois d'avant.
  // On le rattache à ce mois-là pour que l'historique ne change pas.
  function migrerEpargneCalendaire(bundle) {
    const faites = bundle.migrations || [];
    if (faites.includes('epargne-calendaire')) return bundle;
    const ops = (bundle.operations || []).map((o) => (o.poste === EPARGNE && Number(o.montant) < 0 && !o.mois_epargne && jourDe(o.date) <= 10
      ? Object.assign({}, o, { mois_epargne: moisDecale(o.mois || o.date.slice(0, 7), -1) }) : o));
    return Object.assign({}, bundle, { operations: ops, migrations: faites.concat(['epargne-calendaire']) });
  }

  // Règles personnelles : stockées dans les données (regles_auto), jamais dans le code publié.
  // Format : {motif: expression régulière sur le libellé en majuscules, sens: 'credit'|'debit', montant, mois: '01'..'12', max (montant absolu maximal), bloc, poste}
  function reglePerso(o, regles) {
    const L = norm(o.libelle).toUpperCase(), m = o.montant;
    for (const r of regles) {
      let re; try { re = new RegExp(r.motif); } catch (e) { continue; }
      if (!re.test(L)) continue;
      if (r.sens === 'credit' && !(m > 0)) continue;
      if (r.sens === 'debit' && !(m < 0)) continue;
      if (r.montant !== undefined && r.montant !== null && Math.abs(m - Number(r.montant)) > 0.005) continue;
      if (r.mois && o.date.slice(5, 7) !== r.mois) continue;
      if (r.max !== undefined && Math.abs(m) > Number(r.max)) continue;
      return { bloc: r.bloc, poste: r.poste };
    }
    return null;
  }

  // Virement sortant que la banque classe en « Epargne financière » : le virement d'épargne du mois.
  // Passe avant les règles personnelles, qui rangent ces virements dans les mouvements internes.
  const EPARGNE = 'Virement d’épargne';
  const SUIVI_DEFAUT = '2026-10';
  function regleEpargne(o) {
    return o.montant < 0 && /^VIR /.test(norm(o.libelle).toUpperCase()) && /^epargne financi/i.test(o.cat || '') ? { bloc: 'Interne', poste: EPARGNE } : null;
  }

  // Règles génériques, valables pour n'importe quel compte
  function regleGenerique(o) {
    const L = norm(o.libelle).toUpperCase();
    const R = (bloc, poste) => ({ bloc, poste });
    if (/EDENRED/.test(L)) return R('Exclu', 'Non suivis');
    if (/LIVRET A|^VIR EPARGNE|VIREMENT DEPUIS /.test(L)) return R('Interne', 'Mouvements internes');
    if (/CPAM/.test(L)) return R('Enveloppes', 'Santé');
    if (/^RETRAIT DAB/.test(L)) return R('Enveloppes', 'Achats divers');
    const dev = L.match(/ \d+,\d+ ([A-Z]{3}) CB\*/);
    if (dev && dev[1] !== 'EUR' && dev[1] !== 'EU') return R('Hors budget', 'Voyages');
    return null;
  }

  // Catégorie de la banque vers poste, en dernier recours
  const CAT_BANQUE = [
    [/^alimentation/i, 'Charges variables', 'Courses'],
    [/^restaurants/i, 'Loisirs', 'Restos, bars et sorties'],
    [/^(péages|carburant|parking|transports quotidiens)/i, 'Charges variables', 'Carburant et péages'],
    [/^tabac/i, 'Loisirs', 'CE'],
    [/^vêtements/i, 'Loisirs', 'Vêtements'],
    [/^(dons et cadeaux|livres)/i, 'Enveloppes', 'Cadeaux'],
    [/^(divertissement|club \/ association|loisirs - autres)/i, 'Loisirs', 'Restos, bars et sorties'],
    [/^(remboursements frais de santé|médecins|pharmacie|optique|santé - autres)/i, 'Enveloppes', 'Santé'],
    [/^(entretien - réparation|auto \/ moto)/i, 'Enveloppes', 'Entretien voiture et moto'],
    [/^(electronique|bricolage|contraventions|etudes|mobilier)/i, 'Enveloppes', 'Achats divers'],
    [/^bien-être/i, 'Loisirs', 'Soins et coiffeur'],
    [/^vie quotidienne - autres/i, 'Charges variables', 'Maison et quotidien'],
    [/^(transports longue distance|hébergement|voyages)/i, 'Hors budget', 'Voyages'],
    [/^(epargne|revenus épargne|revenus d'épargne|virements reçus de comptes)/i, 'Interne', 'Mouvements internes']
  ];

  // Table apprise : marchand -> poste, quand l'historique est net (au moins 80 % dans le même poste)
  function apprendre(ops) {
    const t = {};
    ops.forEach((o) => {
      if (o.bloc === 'Non classé' || o.bloc === 'Exclu') return;
      const k = marchand(o.libelle), p = o.bloc + '|' + o.poste;
      (t[k] = t[k] || {})[p] = (t[k][p] || 0) + 1;
    });
    const out = {};
    Object.keys(t).forEach((k) => {
      const e = Object.entries(t[k]).sort((a, b) => b[1] - a[1]), n = e.reduce((s, x) => s + x[1], 0);
      if (e[0][1] / n >= 0.8) { const [bloc, poste] = e[0][0].split('|'); out[k] = { bloc, poste }; }
    });
    return out;
  }

  function classer(o, ctx) {
    const k = marchand(o.libelle);
    const perso = ctx.perso.find((p) => p.marchand === k);
    if (perso) return { bloc: perso.bloc, poste: perso.poste, src: 'règle perso' };
    const f = regleEpargne(o) || reglePerso(o, ctx.regles) || regleGenerique(o); if (f) return Object.assign(f, { src: 'règle' });
    // Virements de ou vers des personnes : toujours à vérifier à la main
    if (/^VIR /.test(k)) return { bloc: 'Non classé', poste: 'Non classé', src: 'auto' };
    const a = ctx.appris[k]; if (a) return { bloc: a.bloc, poste: a.poste, src: 'historique' };
    if (!/AMAZON|ALIEXPRESS/.test(k)) for (const [re, bloc, poste] of CAT_BANQUE) if (re.test(o.cat || '')) return { bloc, poste, src: 'catégorie banque' };
    return { bloc: 'Non classé', poste: 'Non classé', src: 'auto' };
  }

  // Fusionne un export dans le jeu de données : les opérations déjà connues gardent leur classement
  function importer(bundle, texte, nomFichier) {
    const brut = lireExport(texte);
    const anciens = bundle.operations || [];
    const cle = (o) => o.date + '|' + norm(o.libelle) + '|' + r2(o.montant).toFixed(2);
    const pool = {}; anciens.forEach((o) => { (pool[cle(o)] = pool[cle(o)] || []).push(o); });
    const ctx = { regles: bundle.regles_auto || [], perso: bundle.regles_perso || [], appris: apprendre(anciens) };
    let maxId = anciens.reduce((m, o) => Math.max(m, Number(o.id) || 0), 0);
    const fn = (nomFichier || '').match(/(\d\d)-(\d\d)-(\d{4})/);
    const dExport = fn ? fn[3] + '-' + fn[2] + '-' + fn[1] : brut.reduce((m, o) => (o.date > m ? o.date : m), '');
    const vus = new Set(); let nouvelles = 0, aClasser = 0, migres = 0;
    const ops = [];
    brut.forEach((o) => {
      const p = pool[cle(o)];
      if (p && p.length) {
        let a = p.shift(); vus.add(a);
        if (a.poste === 'Mouvements internes' && regleEpargne(o)) { a = Object.assign({}, a, { poste: EPARGNE, src: 'règle' }); migres++; }
        ops.push(a);
        return;
      }
      const c = classer(o, ctx);
      if (c.bloc === 'Exclu') return;
      nouvelles++; if (c.bloc === 'Non classé') aClasser++;
      ops.push({ date: o.date, libelle: o.libelle, montant: o.montant, bloc: c.bloc, poste: c.poste, id: ++maxId, mois: o.date.slice(0, 7), jour: frDate(o.date), src: c.src });
    });
    // Opérations plus anciennes que l'export : toutes gardées (l'historique n'est jamais effacé)
    anciens.forEach((o) => { if (!vus.has(o) && o.date < brut.reduce((m, x) => (x.date < m ? x.date : m), '9999')) ops.push(o); });
    ops.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id));
    // Solde de fin de journée : l'export liste les opérations du plus récent au plus ancien, ou l'inverse
    const soldes = {};
    Object.entries(bundle.soldes || {}).forEach(([d, v]) => { soldes[d] = v; });
    const avecSolde = brut.filter((o) => o.solde !== null);
    if (avecSolde.length) {
      const desc = avecSolde[0].date >= avecSolde[avecSolde.length - 1].date;
      const vu = new Set();
      (desc ? avecSolde : avecSolde.slice().reverse()).forEach((o) => { if (!vu.has(o.date)) { vu.add(o.date); soldes[o.date] = o.solde; } });
    }
    const out = Object.assign({}, bundle, { version: 2, operations: ops, soldes, export: dExport, maj: new Date().toISOString() });
    return { bundle: out, stats: { lues: brut.length, nouvelles, aClasser, migres } };
  }

  // Reclassement manuel ; avec `toutes`, mémorise le marchand et reclasse ses opérations non classées
  // moisEpargne : pour un virement d'épargne, le mois pour lequel il compte ('AAAA-MM') ; vide = le mois de sa date
  function reclasser(bundle, id, bloc, poste, toutes, moisEpargne) {
    const ops = bundle.operations.map((o) => Object.assign({}, o));
    const o = ops.find((x) => String(x.id) === String(id)); if (!o) return bundle;
    Object.assign(o, { bloc, poste, src: 'manuel' });
    if (poste === EPARGNE && moisEpargne) o.mois_epargne = moisEpargne; else delete o.mois_epargne;
    let perso = (bundle.regles_perso || []).slice();
    if (toutes) {
      const k = marchand(o.libelle);
      perso = perso.filter((p) => p.marchand !== k).concat([{ marchand: k, bloc, poste }]);
      ops.forEach((x) => { if (x.bloc === 'Non classé' && marchand(x.libelle) === k) Object.assign(x, { bloc, poste, src: 'règle perso' }); });
    }
    return Object.assign({}, bundle, { operations: ops, regles_perso: perso });
  }

  // ---------- Calculs ----------
  // Répartition du reste du mois (revenus du mois moins charges fixes), en pourcentages. L'épargne prend ce qui reste.
  const REPARTITION_DEFAUT = { variables: 30, enveloppes: 25, loisirs: 35 };
  function partsDuReste(bundle) {
    const r = Object.assign({}, REPARTITION_DEFAUT, (bundle && bundle.repartition) || {});
    const p = (k) => Math.max(0, Math.min(100, Number(r[k]) || 0));
    const v = p('variables'), e = p('enveloppes'), l = p('loisirs');
    return { variables: v, enveloppes: e, loisirs: l, epargne: Math.max(0, r2(100 - v - e - l)) };
  }

  function calculer(bundle) {
    const refs = bundle.references, ops = bundle.operations;
    const ref = (id) => { const r = refs.find((x) => x.id === id); return r ? Number(r.montant) : 0; };
    const parType = (t) => refs.filter((r) => r.type === t);
    const somme = (a) => a.reduce((s, x) => s + x, 0);
    const exp = bundle.export || ops.reduce((m, o) => (o.date > m ? o.date : m), '');
    const mc = exp.slice(0, 7), mt = moisDecale(mc, -1), an = mt.slice(0, 4), debutCle = an + '-01';
    const opsDe = (mois, poste) => ops.filter((o) => o.mois === mois && o.poste === poste);
    const net = (mois, poste) => r2(-somme(opsDe(mois, poste).map((o) => Number(o.montant))));
    const recu = (mois, poste) => r2(somme(opsDe(mois, poste).map((o) => Number(o.montant))));

    const fixes = r2(somme(parType('Charge fixe').map((r) => Number(r.montant))));
    const pct = partsDuReste(bundle);
    // Le reste du mois (revenus moins charges fixes prévues) se partage en pourcentages
    const partsDe = (rev) => { const R = Math.max(0, rev - fixes); return { reste: R, variables: R * pct.variables / 100, enveloppes: R * pct.enveloppes / 100, loisirs: R * pct.loisirs / 100, epargne: R * pct.epargne / 100 }; };
    // Dans un groupe, chaque poste reçoit sa part selon son montant de référence (à parts égales s'ils sont tous à zéro)
    const poids = (liste) => { const t = somme(liste.map((r) => Math.max(0, Number(r.montant) || 0))); return (r) => (t > 0 ? Math.max(0, Number(r.montant) || 0) / t : 1 / liste.length); };
    const refsVar = parType('Charge variable'), refsLois = parType('Loisir'), pVar = poids(refsVar), pLois = poids(refsLois);
    const revNormal = r2(ref('rev_sal') + ref('rev_caf') + ref('rev_al'));
    const normalP = partsDe(revNormal);

    // Montant habituel d'un versement : le plus fréquent dans l'historique (Action Logement : 100 €)
    const habituel = (poste) => { const n = {}; ops.forEach((o) => { if (o.poste === poste && o.montant > 0) n[o.montant] = (n[o.montant] || 0) + 1; }); const e = Object.entries(n).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]; return e ? Number(e[0]) : 0; };
    const revenusDe = (mois, enCours) => {
      const sal = recu(moisDecale(mois, -1), 'Salaire');
      let caf = recu(mois, 'CAF'), al = recu(mois, 'Action Logement'), cafEtat = 'reçue', alEtat = 'reçue';
      if (enCours && caf === 0) { caf = ref('rev_caf'); cafEtat = 'attendue'; }
      if (enCours && al === 0) { al = habituel('Action Logement') || ref('rev_al'); alEtat = 'attendue'; }
      return { sal, caf, al, cafEtat, alEtat, total: r2(sal + caf + al) };
    };

    const ligne = (r, bloc, seuil, depense, extra) => {
      const reste = r2(seuil - depense);
      return Object.assign({ id: r.id, bloc, poste: r.poste, seuil: r2(seuil), depense: r2(depense), reste, pct_reste: seuil ? Math.round(reste / seuil * 100) : 0 }, extra || {});
    };
    // Plafonds du mois : la part du groupe, répartie entre ses postes
    const budget = (mois, rev, extra) => {
      const p = partsDe(rev.total);
      return refsLois.map((r) => ligne(r, 'Loisirs', p.loisirs * pLois(r), net(mois, r.poste), extra))
        .concat(refsVar.map((r) => ligne(r, 'Charges variables', p.variables * pVar(r), net(mois, r.poste), extra)));
    };

    // Mois terminé
    const rev = revenusDe(mt, false);
    const lignesMt = budget(mt, rev);
    const env = parType('Enveloppe annuelle').map((r) => {
      const dep = r2(-somme(ops.filter((o) => o.poste === r.poste && o.mois >= debutCle && o.mois <= mt).map((o) => Number(o.montant))));
      return ligne(r, 'Enveloppes', Number(r.montant), dep, { depense_mois: net(mt, r.poste) });
    });
    const gS = somme(lignesMt.map((l) => l.seuil)), gD = somme(lignesMt.map((l) => l.depense));
    const global = { id: 'global', bloc: 'Global', poste: 'Budget du mois (loisirs et charges variables)', seuil: r2(gS), depense: r2(gD), reste: r2(gS - gD), pct_reste: gS ? Math.round((gS - gD) / gS * 100) : 0 };
    const fixesL = parType('Charge fixe').map((r) => {
      const dep = net(mt, r.poste), mtt = Number(r.montant);
      const base = { id: 'f_' + r.id, bloc: 'Charges fixes', poste: r.poste, depense: dep };
      if (r.id === 'sport') {
        // Abonnement mensuel prélevé en début de mois ; un mois peut compter deux prélèvements (décembre 2026).
        // L'ancienne formule de 45 € reste reconnue pour les mois passés.
        const n = mtt > 0 ? dep / mtt : 0, entier = dep > 0 && Math.abs(n - Math.round(n)) < 0.001, f45 = Math.abs(dep - 45) < 0.01;
        const etat = f45 ? 'Formule de 45 € payée' : !entier ? (dep === 0 ? 'Aucun paiement trouvé' : 'Écart') : Math.round(n) === 1 ? 'Conforme' : Math.round(n) + ' prélèvements ce mois';
        return Object.assign(base, { seuil: mtt, ok: f45 || entier, etat, note: 'Mensuel, prélevé en début de mois' });
      }
      if (r.id === 'prime') {
        const att = mt.slice(5) === '02' ? r2(mtt * 12) : 0, ok = Math.abs(dep - att) <= Math.max(1, att * 0.1);
        return Object.assign(base, { seuil: att, ok, etat: ok ? 'Conforme' : dep === 0 ? 'Aucun paiement trouvé' : 'Écart', note: 'Annuel, prélevé en février' });
      }
      const ok = Math.abs(dep - mtt) < 0.01;
      return Object.assign(base, { seuil: mtt, ok, etat: ok ? 'Conforme' : dep === 0 ? 'Aucun paiement trouvé' : 'Écart', note: 'Mensuel' });
    });
    const moisCourant = lignesMt.concat(env, [global], fixesL);

    // ---------- Épargne du mois ----------
    // Ce que le mois laisse à épargner : revenus - charges fixes passées - loisirs et charges variables dépensés - part des enveloppes
    // - trou de la caisse des enveloppes, plus tout ce qui passe d'autre sur le compte (rentrées exceptionnelles, hors budget,
    // opérations à classer, mouvements internes, retraits d'épargne). Ainsi la suite des mois tombe juste avec le solde du compte.
    // Un mois négatif (ou un virement en trop) est reporté sur le suivant.
    const postesFixes = parType('Charge fixe').map((r) => r.poste);
    const postesBudget = refsLois.concat(refsVar).map((r) => r.poste);
    const postesEnv = parType('Enveloppe annuelle').map((r) => r.poste);
    // Le budget actuel (avec le prêt) ne vaut qu'à partir de `suivi_depuis` : le report et la caisse partent de ce mois
    const premierOps = ops.length ? moisDecale(ops.reduce((m, o) => (o.mois < m ? o.mois : m), '9999-99'), 1) : mt;
    const suivi = bundle.suivi_depuis || SUIVI_DEFAUT;
    const premierMois = suivi > premierOps ? suivi : premierOps;
    const partEnv = (m) => (m < premierMois ? 0 : partsDe(revenusDe(m, m === mc).total).enveloppes);
    // Caisse des enveloppes : reçoit la part du mois, paie les enveloppes. Si elle passe sous zéro,
    // le trou est retiré de l'épargne du mois et la caisse repart de zéro.
    const envDep = (mois) => r2(-somme(ops.filter((o) => o.mois === mois && postesEnv.includes(o.poste)).map((o) => Number(o.montant))));
    const trouEnv = {};
    let caisseFin = 0;
    for (let m = premierMois; m <= mt; m = moisDecale(m, 1)) {
      const c = r2(caisseFin + partEnv(m) - envDep(m));
      trouEnv[m] = c < 0 ? -c : 0; caisseFin = Math.max(0, c);
    }
    // Caisse du mois en cours : fin du mois terminé, plus la part de ce mois (comptée dès le 1er), moins les enveloppes déjà payées ce mois-ci
    let verse = 0; for (let m = premierMois; m <= mc; m = moisDecale(m, 1)) verse += partEnv(m);
    const partMc = partEnv(mc);
    const envDepuis = r2(-somme(ops.filter((o) => o.mois >= premierMois && postesEnv.includes(o.poste)).map((o) => Number(o.montant))));
    const caisse = { depuis: moisLabel(premierMois), verse: r2(verse), depense: envDepuis, valeur: r2(caisseFin + partMc - envDep(mc)), mois_suivant: moisLabel(mc) };
    trouEnv[mc] = caisse.valeur < 0 ? -caisse.valeur : 0;

    const REV = ['Salaire', 'CAF', 'Action Logement'];
    const comptes = new Set(postesFixes.concat(postesBudget, postesEnv));
    // Le reste de ce qui passe sur le compte. Un envoi vers l'épargne n'y est pas : il compte dans « déjà viré ».
    // Le salaire reçu dans le mois n'y est pas non plus : il sert au mois suivant.
    const autresDe = (mois) => {
      const x = { exc: 0, hors: 0, interne: 0 };
      ops.forEach((o) => {
        if (o.mois !== mois || comptes.has(o.poste) || (o.bloc === 'Revenus' && REV.includes(o.poste))) return;
        const m = Number(o.montant);
        if (o.poste === EPARGNE && m < 0) return;
        if (o.bloc === 'Exceptionnel') x.exc += m; else if (o.bloc === 'Interne') x.interne += m; else x.hors += m;
      });
      return { exc: r2(x.exc), hors: r2(x.hors), interne: r2(x.interne) };
    };
    const brutVirement = (mois) => {
      const rv = revenusDe(mois, mois === mc).total;
      const fx = r2(somme(postesFixes.map((p) => net(mois, p))));
      const dp = r2(somme(postesBudget.map((p) => net(mois, p))));
      const pe = r2(partEnv(mois)), te = trouEnv[mois] || 0, a = autresDe(mois);
      return { rv, fx, dp, pe, te, exc: a.exc, hors: a.hors, interne: a.interne, v: r2(rv - fx - dp - pe - te + a.exc + a.hors + a.interne) };
    };
    // Mois civil : un envoi vers l'épargne compte pour le mois de sa date, ou pour le mois auquel il est rattaché (mois_epargne).
    // « Déjà viré » ne compte que les envois. Un retrait d'épargne est une entrée d'argent sur le compte (montrée à part).
    const moisEpargne = (o) => o.mois_epargne || o.mois;
    const mvtEpargne = (mois) => {
      const envois = r2(-somme(ops.filter((o) => o.poste === EPARGNE && Number(o.montant) < 0 && moisEpargne(o) === mois).map((o) => Number(o.montant))));
      const retraits = r2(somme(ops.filter((o) => o.poste === EPARGNE && Number(o.montant) > 0 && o.mois === mois).map((o) => Number(o.montant))));
      return { envois, retraits, net: envois };
    };

    // Solde du compte en fin de journée : la valeur lue dans un relevé, sinon le dernier solde connu, corrigé des opérations
    const soldes = bundle.soldes || {}, joursSolde = Object.keys(soldes).sort(), dernierJour = joursSolde[joursSolde.length - 1];
    const soldeLe = (d) => {
      if (!dernierJour) return null;
      const k = joursSolde.filter((x) => x <= d).pop();
      if (k && !ops.some((o) => o.date > k && o.date <= d)) return soldes[k];
      if (d >= dernierJour) return r2(soldes[dernierJour] + somme(ops.filter((o) => o.date > dernierJour && o.date <= d).map((o) => Number(o.montant))));
      return r2(soldes[dernierJour] - somme(ops.filter((o) => o.date > d && o.date <= dernierJour).map((o) => Number(o.montant))));
    };
    // Coussin : somme que tu gardes toujours sur le compte. Elle n'est ni à dépenser, ni à épargner.
    const coussinGarde = Math.max(0, Number(bundle.coussin) || 0);
    // Départ du suivi : l'argent déjà sur le compte la veille du premier mois (sans le salaire, qui sert à ce mois), moins le coussin.
    // Il entre dans l'épargne du premier mois, comme un report.
    const avant = moisDecale(premierMois, -1), soldeAvant = soldeLe(avant + '-31');
    const depart = soldeAvant === null ? 0 : r2(soldeAvant - recu(avant, 'Salaire') - coussinGarde);
    // Chaîne des mois, en argent réel : un mois fini dans le rouge, ou des virements en trop, passent au mois suivant ;
    // un reste à virer reste sur son mois, sauf s'il n'est pas viré (« Je ne le vire pas », non_vires : { mois: mois où il
    // redevient dépensable }). Le choix « Reporter sur le mois suivant » (reporter, par défaut oui, sauf le premier mois suivi)
    // ne change que l'objectif d'épargne du mois en cours, jamais ce calcul en argent réel.
    const choixReport = bundle.reporter || {}, nonVires = bundle.non_vires || {};
    const reporte = (m) => (Object.prototype.hasOwnProperty.call(choixReport, m) ? !!choixReport[m] : m !== premierMois);
    const reportVers = {}, libVers = {}, libere = {};
    let report = depart;
    for (let m = premierMois; m <= mt; m = moisDecale(m, 1)) {
      libVers[m] = r2(libere[m] || 0);
      reportVers[m] = r2(report + libVers[m]);
      const ecart = r2(brutVirement(m).v + reportVers[m] - mvtEpargne(m).envois);
      if (ecart > 0 && nonVires[m]) { const t = typeof nonVires[m] === 'string' && nonVires[m] > m ? nonVires[m] : moisDecale(m, 1); libere[t] = r2((libere[t] || 0) + ecart); }
      report = Math.min(0, ecart);
    }
    libVers[mc] = r2(libere[mc] || 0);
    reportVers[mc] = mc >= premierMois ? r2(report + libVers[mc]) : 0;
    // Report appliqué à l'objectif du mois en cours : l'argent d'avant le budget s'il est le premier mois, sinon l'écart
    // négatif du mois terminé, s'il est reporté
    const negMc = mc > premierMois ? report : 0;
    const reportObjMc = mc === premierMois ? reportVers[mc] : (reporte(mt) ? negMc : 0);
    report = reportVers[mt] || 0;
    const vir = brutVirement(mt), virTotal = r2(vir.v + report);
    const mvt = mvtEpargne(mt), deja = mvt.envois;
    // objectif (part épargne), plafonds (loisirs et variables), fixes_prevues et sous_fixes (revenus sous les charges fixes prévues)
    // permettent de lire le même total en partant de l'objectif : objectif + plafonds non dépensés + charges fixes moins chères + …
    const calculDe = (b, m) => ({ revenus: b.rv, fixes: b.fx, depenses: b.dp, enveloppes: b.pe, trou: b.te, exc: b.exc, hors: b.hors, interne: b.interne,
      objectif: r2(partsDe(b.rv).epargne), plafonds: r2(partsDe(b.rv).loisirs + partsDe(b.rv).variables), fixes_prevues: r2(fixes), sous_fixes: r2(Math.min(0, b.rv - fixes)), pct: pct.epargne,
      report: r2((reportVers[m] || 0) - (libVers[m] || 0)), libere: libVers[m] || 0, reporte: m === premierMois || reporte(moisDecale(m, -1)), depart: m === premierMois });
    // Épargne par mois : les 3 derniers mois terminés (pas avant le début du suivi)
    const epargneTermine = (m) => {
      const b = brutVirement(m), a = r2(b.v + (reportVers[m] || 0)), mv = mvtEpargne(m), nv = !!nonVires[m] && a - mv.envois > 0.005;
      return { cle: m, libelle: moisLabel(m), etat: 'termine', a_epargner: a, vire: mv.envois, retraits: mv.retraits, reste: nv ? 0 : r2(Math.max(0, a - mv.envois)),
        non_vire: nv ? r2(a - mv.envois) : 0, ecart: r2(a - mv.envois), reporte: reporte(m), dernier: m === mt, suivant: moisDecale(m, 1),
        en_trop: r2(Math.max(0, mv.envois - Math.max(0, a))), negatif: a < 0, calcul: calculDe(b, m),
        virements: ops.filter((o) => o.poste === EPARGNE && Number(o.montant) < 0 && moisEpargne(o) === m).map((o) => o.id) };
    };
    const epTermines = [];
    for (let m = mt, n = 0; n < 3 && m >= premierMois; m = moisDecale(m, -1), n++) epTermines.push(epargneTermine(m));
    const aVirerPasses = r2(somme(epTermines.map((x) => x.reste)));
    const resteVir = r2(virTotal - deja);
    const manque = resteVir < 0 ? -resteVir : 0;

    // ---------- Mois en cours ----------
    const revMc = revenusDe(mc, true);
    const pMc = partsDe(revMc.total);
    const moisEnCours = budget(mc, revMc, { mois: mc });
    const jourOf = (iso) => Number(iso.slice(8, 10));
    const nbJoursDe = (m) => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate();
    const nbJours = nbJoursDe(mc);
    const auj = exp.slice(0, 7) === mc ? jourOf(exp) : nbJours;
    // Jour habituel d'une opération : celui du dernier passage (charges fixes, salaire)
    const jourHabituel = (poste) => { const l = ops.filter((o) => o.poste === poste && o.mois < mc).sort((a, b) => (a.date < b.date ? 1 : -1))[0]; return l ? Math.min(jourOf(l.date), nbJours) : null; };
    const blocsBudget = { Loisirs: 0, 'Charges variables': 0 };
    moisEnCours.forEach((l) => { blocsBudget[l.bloc] += l.depense; });
    const envMc = parType('Enveloppe annuelle').map((r) => {
      const dep = r2(-somme(ops.filter((o) => o.poste === r.poste && o.mois >= mc.slice(0, 4) + '-01' && o.mois <= mc).map((o) => Number(o.montant))));
      return ligne(r, 'Enveloppes', Number(r.montant), dep, { depense_mois: net(mc, r.poste) });
    });
    const envDepMc = r2(somme(envMc.map((l) => l.depense_mois)));

    // Charges fixes encore attendues ce mois-ci. « Pas ce mois-ci » (fixes_sautes) : la charge n'est pas attendue ce mois-là.
    const sautes = bundle.fixes_sautes || {};
    const saute = (mois, r) => (sautes[mois] || []).includes(r.id);
    const attenduDe = (r, mois) => (r.id === 'prime' ? (mois.slice(5) === '02' ? r2(Number(r.montant) * 12) : 0) : r2(Number(r.montant)));
    const fixesMc = parType('Charge fixe').map((r) => {
      const passe = net(mc, r.poste), att = attenduDe(r, mc), s = saute(mc, r);
      return { id: r.id, mois: mc, poste: r.poste, passe, attendu: att, jour: jourHabituel(r.poste), saute: s, reste: passe > 0.01 || s || att <= 0 ? 0 : att };
    });
    const fixesVenirMc = r2(somme(fixesMc.map((f) => f.reste)));
    // Rentrées exceptionnelles du mois : chacune peut être ajoutée à l'épargne du mois (vers_epargne)
    const excMc = ops.filter((o) => o.mois === mc && o.bloc === 'Exceptionnel' && Number(o.montant) > 0)
      .map((o) => ({ id: o.id, date: o.date, libelle: o.libelle, poste: o.poste, montant: Number(o.montant), vers_epargne: !!o.vers_epargne }));
    const ajouteMc = r2(somme(excMc.filter((x) => x.vers_epargne).map((x) => x.montant)));
    const mvMc = mvtEpargne(mc);
    // Épargne du mois en cours : la part épargne du reste, plus le report du mois terminé, plus les rentrées ajoutées
    const objMc = r2(pMc.epargne + reportObjMc + ajouteMc);
    const revAttMc = r2((revMc.cafEtat === 'attendue' ? revMc.caf : 0) + (revMc.alEtat === 'attendue' ? revMc.al : 0));
    // Sans solde connu : le reste des loisirs et des charges variables, moins le trou éventuel de la caisse
    const resteBudget = r2(somme(moisEnCours.map((l) => l.reste)) + Math.min(0, caisse.valeur));

    // ---------- Ce que tu peux dépenser : à partir du solde du compte ----------
    // Solde + revenus encore attendus - charges fixes encore attendues - épargne à virer des mois terminés - épargne du mois à garder
    // - argent de la caisse des enveloppes - coussin. Dès que le salaire du mois suivant est arrivé, le chiffre vaut jusqu'à la fin
    // de ce mois-là : le mois en cours garde pour l'épargne ce qu'il a laissé, et le mois suivant réserve ses charges fixes, sa part
    // des enveloppes et sa part épargne.
    const solde = dernierJour ? soldeLe(exp >= dernierJour ? exp : dernierJour) : null;
    const salSuivant = recu(mc, 'Salaire');
    const bascule = salSuivant > 0;
    const mn = moisDecale(mc, 1);
    let dispo = null, aMcBascule = null, bMcBascule = null;
    if (solde !== null) {
      const L = (id, libelle, montant, sous) => ({ id, libelle, montant: r2(montant), sous: sous || '' });
      let lignes, fixesListe = fixesMc.filter((f) => f.attendu > 0 && !(f.passe > 0.01));
      const nomsRev = (c, a) => [c > 0.01 ? 'CAF' : '', a > 0.01 ? 'Action Logement' : ''].filter(Boolean).join(', ');
      const cafAtt = revMc.cafEtat === 'attendue' ? revMc.caf : 0, alAtt = revMc.alEtat === 'attendue' ? revMc.al : 0;
      if (!bascule) {
        lignes = [L('solde', 'Sur ton compte', solde), L('revenus', 'Revenus encore attendus', revAttMc, nomsRev(cafAtt, alAtt)),
          L('fixes', 'Prélèvements encore attendus', -fixesVenirMc), L('passes', 'Épargne à virer', -aVirerPasses, 'Des mois passés'),
          L('epargne', 'Épargne ' + (/^[aeiou]/.test(moisNom(mc)) ? 'd’' : 'de ') + moisNom(mc) + ' à garder', -Math.max(0, r2(objMc - mvMc.envois))),
          L('caisse', 'Argent des enveloppes', -Math.max(0, caisse.valeur)), L('coussin', 'Coussin', -coussinGarde)];
      } else {
        const revMn = { sal: salSuivant, caf: ref('rev_caf'), al: habituel('Action Logement') || ref('rev_al') };
        const pMn = partsDe(revMn.sal + revMn.caf + revMn.al);
        const fixesMn = parType('Charge fixe').map((r) => ({ id: r.id, mois: mn, poste: r.poste, passe: 0, attendu: attenduDe(r, mn), jour: jourHabituel(r.poste), saute: saute(mn, r) }))
          .map((f) => Object.assign(f, { reste: f.saute || f.attendu <= 0 ? 0 : f.attendu }));
        fixesListe = fixesListe.concat(fixesMn.filter((f) => f.attendu > 0));
        bMcBascule = brutVirement(mc);
        aMcBascule = r2(bMcBascule.v - fixesVenirMc + (reportVers[mc] || 0));
        const nomMn = moisNom(mn), d = (/^[aeiou]/.test(nomMn) ? 'd’' : 'de ') + nomMn, dMc = (/^[aeiou]/.test(moisNom(mc)) ? 'd’' : 'de ') + moisNom(mc);
        const epMc = r2(aMcBascule - mvMc.envois);
        lignes = [L('solde', 'Sur ton compte', solde), L('revenus', 'Revenus encore attendus', revAttMc + revMn.caf + revMn.al, nomsRev(cafAtt + revMn.caf, alAtt + revMn.al)),
          L('fixes', 'Prélèvements encore attendus', -r2(fixesVenirMc + somme(fixesMn.map((f) => f.reste)))), L('passes', 'Épargne à virer', -aVirerPasses, 'Des mois passés'),
          L('epargne', 'Épargne ' + dMc + ' à garder', -Math.max(0, epMc), 'Ce que le mois laisse'),
          L('epargne_suivant', 'Épargne ' + d + ' à garder', -Math.max(0, r2(pMn.epargne + (reporte(mc) ? Math.min(0, epMc) : 0))), pct.epargne + ' % du reste' + (epMc < 0 && reporte(mc) ? ', −' + Math.round(-epMc).toLocaleString('fr-FR') + ' € de report' : '')),
          L('caisse', 'Argent des enveloppes', -r2(Math.max(0, caisse.valeur) + pMn.enveloppes), 'Avec la part ' + d), L('coussin', 'Coussin', -coussinGarde)];
      }
      const jours = bascule ? nbJours - auj + nbJoursDe(mn) : nbJours - auj;
      // Une épargne à garder négative (virements en avance, ou manque reporté plus grand que la part épargne) n'est jamais
      // ajoutée à ce que tu peux dépenser : cet argent n'est plus sur le compte. Ce que tu dépenses en moins la rattrape.
      const brut = bascule ? null : r2(solde + revAttMc - fixesVenirMc - aVirerPasses - (objMc - mvMc.envois) - Math.max(0, caisse.valeur) - coussinGarde);
      dispo = { valeur: r2(somme(lignes.map((l) => l.montant))), solde, date: exp >= dernierJour ? exp : dernierJour, bascule, fin: bascule ? mn : mc, fin_jour: nbJoursDe(bascule ? mn : mc), jours, lignes,
        fixes: fixesListe, exc: excMc, coussin: coussinGarde };
      dispo.retenu = bascule ? 0 : r2(brut - dispo.valeur);
      // Le mois en cours seul : le salaire déjà reçu pour le mois suivant, ses charges et sa part ne comptent pas encore
      if (bascule) {
        const nomMc = moisNom(mc), dMois = (/^[aeiou]/.test(nomMc) ? 'd’' : 'de ') + nomMc;
        const lm = [L('solde', 'Sur ton compte', solde), L('salaire_suivant', 'Salaire déjà reçu', -salSuivant, 'Il compte pour ' + moisNom(mn)),
          L('revenus', 'Revenus encore attendus', revAttMc, nomsRev(cafAtt, alAtt)), L('fixes', 'Prélèvements encore attendus', -fixesVenirMc),
          L('passes', 'Épargne à virer', -aVirerPasses, 'Des mois passés'),
          L('epargne', 'Épargne ' + dMois + ' à garder', -Math.max(0, r2(objMc - mvMc.envois))),
          L('caisse', 'Argent des enveloppes', -Math.max(0, caisse.valeur)), L('coussin', 'Coussin', -coussinGarde)];
        dispo.mois = { valeur: r2(somme(lm.map((l) => l.montant))), lignes: lm, jours: nbJours - auj, fin: mc, fin_jour: nbJours };
      }
    }

    // Épargne prévue du mois en cours (onglet Épargne) : ce qu'il restera si tu dépenses ce que tu peux, ni plus, ni moins.
    // Un dépassement à ce jour vient en moins. Après l'arrivée du salaire, c'est ce que le mois a laissé.
    const depasse = Math.min(0, dispo ? dispo.valeur : resteBudget);
    const retenu = dispo ? dispo.retenu : 0;
    const aMc = bascule && dispo ? aMcBascule : r2(objMc + retenu + depasse);
    const calculMc = bascule && dispo
      ? Object.assign(calculDe(bMcBascule, mc), { fixes_venir: fixesVenirMc })
      : { part: r2(pMc.epargne), pct: pct.epargne, report: reportObjMc, ajoute: ajouteMc, retenu, depasse, depart: mc === premierMois, non_reporte: r2(negMc - (mc === premierMois ? 0 : reportObjMc)), libere: libVers[mc] || 0 };
    const prevu = { cle: mc, libelle: moisLabel(mc), etat: 'prevu', a_epargner: aMc, vire: mvMc.envois, retraits: mvMc.retraits, reste: r2(Math.max(0, aMc - mvMc.envois)), en_trop: 0, negatif: aMc < 0,
      bascule: bascule && !!dispo, calcul: calculMc, reporte: reporte(mc), suivant: moisDecale(mc, 1), ecart: r2(aMc - mvMc.envois), virements: ops.filter((o) => o.poste === EPARGNE && Number(o.montant) < 0 && moisEpargne(o) === mc).map((o) => o.id) };

    const nc = ops.filter((o) => o.bloc === 'Non classé').length;
    const S = (id, libelle, valeur, unite) => ({ id, libelle, valeur, unite: unite || '' });
    const synthese = [
      S('mois', 'Mois affiché', moisLabel(mt)),
      S('revenus', 'Revenus du mois', rev.total, '€'),
      S('salaire', 'Salaire versé fin ' + moisNom(moisDecale(mt, -1)), rev.sal, '€'),
      S('salaire_mois', 'Mois du salaire', moisNom(moisDecale(mt, -1))),
      S('caf', 'CAF', rev.caf, '€'),
      S('al', 'Action Logement', rev.al, '€'),
      S('a_partager', 'Reste à partager (revenus moins charges fixes)', r2(partsDe(rev.total).reste), '€'),
      S('loisirs_mois', 'Budget loisirs du mois', r2(partsDe(rev.total).loisirs), '€'),
      S('variables_mois', 'Budget des charges variables du mois', r2(partsDe(rev.total).variables), '€'),
      S('debut_enveloppes', 'Année des enveloppes', 'janvier à décembre ' + an),
      S('maj', 'Export utilisé', frDate(exp)),
      S('mois_cle', 'Clé du mois affiché', mt),
      S('debut_cle', 'Premier mois des enveloppes', debutCle),
      S('nc', 'Opérations non classées', nc),
      S('fix_ko', 'Charges fixes à vérifier', fixesL.filter((l) => !l.ok).length),
      S('mc_mois', 'Mois en cours', moisLabel(mc)),
      S('mc_maj', 'Dépenses du mois en cours jusqu’au', frDate(exp)),
      S('mc_revenus', 'Revenus du mois en cours', revMc.total, '€'),
      S('mc_salaire', 'Salaire versé fin ' + moisNom(mt), revMc.sal, '€'),
      S('mc_salaire_mois', 'Mois du salaire', moisNom(mt)),
      S('mc_caf', 'CAF', revMc.caf, '€'),
      S('mc_caf_etat', 'État CAF', revMc.cafEtat),
      S('mc_al', 'Action Logement', revMc.al, '€'),
      S('mc_al_etat', 'État Action Logement', revMc.alEtat),
      S('mc_loisirs', 'Budget loisirs du mois en cours', r2(pMc.loisirs), '€'),
      S('tr_mois', 'Mois du virement', moisLabel(mt)),
      S('tr_revenus', 'Revenus du mois', vir.rv, '€'),
      S('tr_fixes', 'Charges fixes passées', vir.fx, '€'),
      S('tr_depenses', 'Loisirs et charges variables dépensés', vir.dp, '€'),
      S('tr_env', 'Part des enveloppes du mois', vir.pe, '€'),
      S('tr_trou_env', 'Dépassement de la caisse des enveloppes', vir.te, '€'),
      S('tr_exc', 'Rentrées exceptionnelles', vir.exc, '€'),
      S('tr_hors', 'Hors budget et à classer', vir.hors, '€'),
      S('tr_interne', 'Mouvements internes et retraits d’épargne', vir.interne, '€'),
      S('tr_envois', 'Envoyé vers l’épargne', mvt.envois, '€'),
      S('tr_retraits', 'Retiré de l’épargne', mvt.retraits, '€'),
      S('tr_manque', 'Manque du mois', manque, '€'),
      S('tr_report', 'Report du mois précédent', report, '€'),
      S('tr_virement', 'À virer', Math.max(0, virTotal), '€'),
      S('tr_deja', 'Déjà viré (envois vers l’épargne)', deja, '€'),
      S('tr_reste', 'Reste à virer', Math.max(0, resteVir), '€'),
      S('tr_etat', 'État du virement', manque > 0 ? 'Mois fini à −' + fr2(manque) + ' € : ce manque est déduit du mois suivant.' : virTotal <= 0 ? 'Rien à virer ce mois-ci.' : deja <= 0 ? 'Pas encore fait.' : resteVir <= 0 ? 'Fait.' : 'En partie fait.')
    ];

    // Coussin historique : solde du compte courant la veille de chaque salaire (fin du mois budgétaire)
    const seuilCoussin = Number(bundle.coussin_min) || 150;
    const coussinL = [];
    if (joursSolde.length) {
      const moisSal = [...new Set(ops.filter((o) => o.poste === 'Salaire' && jourDe(o.date) >= 20).map((o) => o.mois))].sort();
      moisSal.forEach((m) => {
        const dSal = ops.filter((o) => o.poste === 'Salaire' && o.mois === m && jourDe(o.date) >= 20).map((o) => o.date).sort()[0];
        const veille = joursSolde.filter((d) => d < dSal).pop();
        if (veille && veille >= joursSolde[0]) coussinL.push({ mois: m, mois_lib: moisLabel(m), date: veille, jour: frDate(veille), solde: soldes[veille] });
      });
    }
    coussinL.forEach((c, i) => { c.ecart = i ? r2(c.solde - coussinL[i - 1].solde) : null; });
    const dernier = coussinL[coussinL.length - 1] || null;
    const coussin = { seuil: seuilCoussin, liste: coussinL.slice(-12), dernier, sous_seuil: !!dernier && dernier.solde < seuilCoussin, baisse: !!dernier && dernier.ecart !== null && dernier.ecart < 0 };

    // ---------- Répartition réelle (repère 50 / 30 / 20) ----------
    // Moyenne des mois terminés (12 au plus), sur ce qui est vraiment passé sur le compte.
    // Obligations : charges fixes, charges variables, enveloppes de santé et d'entretien.
    // Plaisir : loisirs, autres enveloppes, hors budget (voyages). Les revenus exceptionnels ne comptent pas.
    const groupeDe = (o) => (o.bloc === 'Charges fixes' || o.bloc === 'Charges variables' ? 'obligations'
      : o.bloc === 'Loisirs' || o.bloc === 'Hors budget' ? 'plaisir'
      : o.bloc === 'Enveloppes' ? (/sant|entretien/i.test(o.poste) ? 'obligations' : 'plaisir') : null);
    const depGroupe = {};
    ops.forEach((o) => { const g = groupeDe(o); if (g) { const k = o.mois + '|' + g; depGroupe[k] = (depGroupe[k] || 0) - Number(o.montant); } });
    const repartitionReelle = (liste) => {
      const moy = (f) => (liste.length ? r2(somme(liste.map(f)) / liste.length) : 0);
      const x = { mois: liste, revenus: moy((m) => revenusDe(m, false).total), salaire: moy((m) => revenusDe(m, false).sal),
        obligations: moy((m) => depGroupe[m + '|obligations'] || 0), plaisir: moy((m) => depGroupe[m + '|plaisir'] || 0) };
      x.depenses = r2(x.obligations + x.plaisir); x.epargne = r2(x.revenus - x.depenses);
      const pr = (y) => (x.revenus > 0 ? y / x.revenus : 0);
      x.pct = { obligations: pr(x.obligations), plaisir: pr(x.plaisir), epargne: pr(x.epargne) };
      return x;
    };
    const moisReels = [];
    if (ops.length) for (let m = mt; m >= premierOps && moisReels.length < 12; m = moisDecale(m, -1)) moisReels.unshift(m);
    const reel = repartitionReelle(moisReels);
    const dernierReel = moisReels.length ? repartitionReelle([mt]) : null;
    // Budget d'un mois normal : revenus de référence, charges fixes, puis le reste partagé en pourcentages
    const normal = { revenus: revNormal, fixes, reste: r2(normalP.reste), variables: r2(normalP.variables), env: r2(normalP.enveloppes), loisirs: r2(normalP.loisirs), epargne: r2(normalP.epargne) };
    const depNormal = r2(fixes + normalP.variables + normalP.enveloppes + normalP.loisirs);
    // Base des projections : la moyenne réelle, ou le budget de référence tant qu'aucun mois n'est terminé
    const base = reel.mois.length
      ? { revenus: reel.revenus, depenses: reel.depenses, epargne: reel.epargne, plaisir: reel.plaisir, salaire: reel.salaire > 0 ? reel.salaire : ref('rev_sal'), reel: true }
      : { revenus: revNormal, depenses: depNormal, epargne: normal.epargne, plaisir: normal.loisirs, salaire: ref('rev_sal'), reel: false };
    base.pct_epargne = base.revenus > 0 ? base.epargne / base.revenus : 0;

    const vue = {
      mc, mois_mc: moisLabel(mc), auj, nbJours, revenus: revMc.total, pct,
      revenus_detail: revMc,
      prevu: { loisirs: r2(pMc.loisirs), variables: r2(pMc.variables), env: r2(partMc), fixes, reste: r2(pMc.reste), epargne: r2(pMc.epargne) },
      depense: { loisirs: r2(blocsBudget.Loisirs), variables: r2(blocsBudget['Charges variables']), env: envDepMc },
      postes: moisEnCours, enveloppes: envMc, fixes_mc: fixesMc, reste_budget: resteBudget, dispo,
      epargne: { mois: moisLabel(mt), cle: mt, a_virer: Math.max(0, virTotal), deja, reste: Math.max(0, resteVir), manque, retraits: mvt.retraits, trou_env: vir.te },
      coussin,
      caisse, nc, fixKo: fixesL.filter((l) => !l.ok).map((l) => l.poste),
      normal,
      patrimoine: patrimoine(bundle, mc, depNormal),
      reel, dernier: dernierReel, base
    };
    vue.epargne_mois = [prevu].concat(epTermines);
    vue.a_virer = aVirerPasses;

    // Les montants calculés de la page Règles suivent la répartition
    const refsAff = refs.map((r) => (r.id === 'part_loisirs' ? Object.assign({}, r, { montant: pct.loisirs }) : r.id === 'env_mois' ? Object.assign({}, r, { montant: r2(normalP.enveloppes) }) : r));
    return {
      datasets: { mois_courant: moisCourant, mois_en_cours: moisEnCours, operations: ops, references: refsAff, regles: bundle.regles || [], synthese },
      textes: { mois: moisNom(mt), mois_lib: moisLabel(mt), mois_mc: moisLabel(mc), annee: an, annee_suiv: String(Number(an) + 1) },
      vue
    };
  }

  // ---------- Patrimoine ----------
  // bundle.patrimoine : { livret: {valeur, date}, pea: [{date, valeur}], tr: {date, solde, fins: {mois: solde}, versements, spie: [{date, montant}], titres, actions}, spie: {valeurs: [{date, valeur}], abondements: [{date, montant}]}, pret: {capital, date, taux, mensualite, debut} }
  // Livret A : valeur saisie, ajustée par les virements depuis ou vers le livret vus sur le compte courant.
  function patrimoine(bundle, mc, depMois) {
    const P = bundle.patrimoine || {}, ops = bundle.operations || [];
    const finMois = (m) => m + '-31';
    const fluxLivret = ops.filter((o) => /LIVRET A/i.test(o.libelle) && o.bloc === 'Interne');
    // Après la valeur saisie, chaque 1er janvier ajoute les intérêts estimés (taux saisi × valeur au 31 décembre)
    const livretAu = (d) => {
      if (!P.livret) return null;
      const b = P.livret, taux = Number(b.taux) || 0;
      if (d < b.date) return r2(b.valeur + fluxLivret.filter((o) => o.date > d && o.date <= b.date).reduce((s, o) => s + Number(o.montant), 0));
      let v = b.valeur, depuis = b.date;
      for (let an = Number(b.date.slice(0, 4)) + 1; an + '-01-01' <= d; an++) {
        const jan = an + '-01-01';
        v -= fluxLivret.filter((o) => o.date > depuis && o.date < jan).reduce((s, o) => s + Number(o.montant), 0);
        v += v * taux / 100; depuis = jan > depuis ? (an - 1) + '-12-31' : depuis;
      }
      v -= fluxLivret.filter((o) => o.date > depuis && o.date <= d).reduce((s, o) => s + Number(o.montant), 0);
      return r2(v);
    };
    // Avant la première valeur saisie, le PEA compte pour 0 (sauf pour la valeur du jour)
    const peaAu = (d) => { const l = (P.pea || []).filter((x) => x.date <= d).sort((a, b) => (a.date < b.date ? 1 : -1))[0]; return l ? l.valeur : (P.pea || []).length ? 0 : null; };
    // Share for you SPIE : dernière valeur saisie, plus les prélèvements vus sur Trade Republic après elle ; sans valeur saisie, le total versé
    const spieVers = (P.tr && P.tr.spie) || [], spieVals = (P.spie && P.spie.valeurs) || [];
    const spieAu = (d) => {
      const v = spieVals.filter((x) => x.date <= d).sort((a, b) => (a.date < b.date ? 1 : -1))[0], depuis = v ? v.date : '';
      const ajout = spieVers.filter((x) => x.date > depuis && x.date <= d).reduce((s, x) => s + Number(x.montant), 0);
      return v || ajout ? r2((v ? Number(v.valeur) : 0) + ajout) : null;
    };
    const abondements = (P.spie && P.spie.abondements) || [];
    const trAu = (m) => {
      if (!P.tr) return null;
      const ks = Object.keys(P.tr.fins || {}).filter((k) => k <= m).sort();
      return ks.length ? P.tr.fins[ks[ks.length - 1]] : 0;
    };
    const detteAu = (m) => {
      const p = P.pret; if (!p) return null;
      if (p.debut && m < p.debut) return 0;
      const t = Number(p.taux) / 100 / 12, k0 = p.date.slice(0, 7);
      let c = Number(p.capital);
      if (m >= k0) for (let x = k0; x < m; x = moisDecale(x, 1)) c = Math.max(0, c * (1 + t) - p.mensualite);
      else for (let x = k0; x > m; x = moisDecale(x, -1)) c = (c + p.mensualite) / (1 + t);
      return r2(c);
    };
    const finPret = () => {
      const p = P.pret; if (!p || !(p.mensualite > 0)) return null;
      const t = Number(p.taux) / 100 / 12; let c = Number(p.capital), m = p.date.slice(0, 7), n = 0;
      while (c > 0.01 && n < 600) { c = c * (1 + t) - p.mensualite; m = moisDecale(m, 1); n++; }
      return moisLabel(m);
    };
    const aujourd = bundle.export || new Date().toISOString().slice(0, 10);
    // Valeur du jour : une saisie faite après le dernier relevé (PEA, SPIE) compte quand même
    const derSaisie = [...(P.pea || []), ...((P.spie && P.spie.valeurs) || [])].reduce((m, x) => (x.date > m ? x.date : m), aujourd);
    const livret = livretAu(aujourd), pea = peaAu(derSaisie), titres = P.tr && P.tr.titres ? Number(P.tr.titres) : 0, tr = P.tr ? r2(P.tr.solde + titres) : null, dette = detteAu(mc);
    const spieV = spieAu(derSaisie), spieDer = spieVals.slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    const brut = r2((livret || 0) + (pea || 0) + (tr || 0) + (spieV || 0)), netV = r2(brut - (dette || 0));
    // Courbe : fins de mois, depuis le déblocage du prêt (ou 12 mois au plus)
    let m0 = moisDecale(mc, -11);
    if (P.pret && P.pret.debut && P.pret.debut > m0) m0 = P.pret.debut;
    const courbe = [];
    for (let m = m0; m <= mc; m = moisDecale(m, 1)) {
      const d = m === mc ? aujourd : finMois(m);
      const b = r2((livretAu(d) || 0) + (peaAu(d) || 0) + (m === mc ? tr || 0 : trAu(m) || 0) + (spieAu(d) || 0)), dt = detteAu(m) || 0;
      // suivi : le PEA et Trade Republic comptent pour 0 avant leur première valeur saisie, la variation n'a alors pas de sens
      const suivi = (!P.pea || P.pea.some((x) => x.date <= d)) && (!P.tr || m === mc || Object.keys(P.tr.fins || {}).some((k) => k <= m));
      courbe.push({ mois: m, brut: b, dette: dt, net: r2(b - dt), suivi });
    }
    // Ce qui a bougé dans un mois terminé : valeur nette de fin du mois d'avant à fin du mois.
    // Mis de côté = argent entré dans le Livret A, le PEA et Trade Republic ; prêt = baisse de la dette ;
    // marchés = le reste (gains et pertes du PEA et des actions, intérêts). Une valeur du PEA ou des actions
    // n'est prise que si elle date de moins de 10 jours autour de la fin du mois, sinon marchés reste inconnu.
    const jours = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
    const finReelle = (m) => { const d = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)); return d.toISOString().slice(0, 10); };
    const pres = (liste, d) => { const l = (liste || []).filter((x) => jours(x.date, d) <= 10).sort((a, b) => jours(a.date, d) - jours(b.date, d))[0]; return l ? Number(l.valeur) : null; };
    // Actions du compte-titres, datées à chaque import du PDF ; avant cet historique, seule la dernière valeur, à la date du dernier PDF (dernière valeur du PEA)
    const peaFin = (P.pea || []).reduce((a, x) => (x.date > a ? x.date : a), '');
    const actions = P.tr && P.tr.actions && P.tr.actions.length ? P.tr.actions : P.tr && P.tr.titres && peaFin ? [{ date: peaFin, valeur: P.tr.titres }] : [];
    const bouge = (m) => {
      const m0 = moisDecale(m, -1), d0 = finReelle(m0), d1 = finReelle(m);
      const versLivret = -fluxLivret.filter((o) => o.date > d0 && o.date <= d1).reduce((s, o) => s + Number(o.montant), 0);
      const versTR = P.tr && P.tr.versements ? Number(P.tr.versements[m] || 0) : 0;
      // detteAu(m) est la dette avant la mensualité du mois : la dette de fin de mois est celle du mois suivant
      const pret = P.pret ? r2((detteAu(m) || 0) - (detteAu(moisDecale(m, 1)) || 0)) : 0;
      const abond = r2(abondements.filter((x) => x.date > d0 && x.date <= d1).reduce((s, x) => s + Number(x.montant), 0));
      const manque = [];
      const peaV = (d) => (P.pea && P.pea.length ? pres(P.pea, d) : 0), actV = (d) => (actions.length ? pres(actions, d) : (P.tr && P.tr.titres ? null : 0));
      const trCash = (mm) => (P.tr ? (trAu(mm) || 0) : 0);
      const p0 = peaV(d0), p1 = peaV(d1), a0 = actV(d0), a1 = actV(d1);
      if (p0 === null) manque.push('la valeur du PEA début ' + moisNom(m));
      if (p1 === null) manque.push('la valeur du PEA fin ' + moisNom(m));
      if (a0 === null) manque.push('tes actions début ' + moisNom(m));
      if (a1 === null) manque.push('tes actions fin ' + moisNom(m));
      if (P.tr && P.tr.fins && !P.tr.versements) manque.push('un nouvel import de l’export Trade Republic');
      if (P.tr && P.tr.date && P.tr.date < d1 && jours(P.tr.date, d1) > 10) manque.push('l’export Trade Republic de fin ' + moisNom(m));
      const livret = r2((livretAu(d1) || 0) - (livretAu(d0) || 0));
      const mis = r2(versLivret + versTR + abond), spieD = r2((spieAu(d1) || 0) - (spieAu(d0) || 0));
      let marches = null, total = null;
      if (!manque.length) {
        const place = r2(livret + (p1 - p0) + (a1 - a0) + (trCash(m) - trCash(m0)) + spieD);
        total = r2(place + pret); marches = r2(total - mis - pret);
      }
      return { mois: m, mis, mis_livret: r2(versLivret), mis_tr: r2(versTR), mis_abond: abond, pret, marches, total, manque };
    };
    let mb = moisDecale(mc, -1), b0 = moisDecale(mc, -12);
    if (P.pret && P.pret.debut && moisDecale(P.pret.debut, 1) > b0) b0 = moisDecale(P.pret.debut, 1);
    const bouges = [];
    for (; mb >= b0; mb = moisDecale(mb, -1)) bouges.push(bouge(mb));
    const peaDer = (P.pea || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1))[0];
    return {
      complet: livret !== null && pea !== null && tr !== null && dette !== null,
      livret, pea, pea_date: peaDer ? frDate(peaDer.date) : '', tr, tr_titres: titres, tr_date: P.tr ? frDate(P.tr.date) : '',
      spie: spieV, spie_date: spieDer ? frDate(spieDer.date) : '', spie_abond: r2(abondements.filter((x) => x.date.slice(0, 4) === aujourd.slice(0, 4)).reduce((s, x) => s + Number(x.montant), 0)),
      dette, fin_pret: finPret(), brut, net: netV, courbe, bouges,
      livret_taux: P.livret && P.livret.taux ? Number(P.livret.taux) : null,
      matelas: depMois > 0 ? Math.round((livret || 0) / depMois * 10) / 10 : 0
    };
  }

  // ---------- Projections (questions facultatives : ce qui manque prend une hypothèse) ----------
  const val = (x) => (x === '' || x === null || x === undefined || !isFinite(Number(x)) ? null : Number(x));
  const choix = (x, def) => { const v = val(x); return v === null ? { v: def, hyp: true } : { v, hyp: false }; };
  const moisEntre = (deK, aK) => (Number(aK.slice(0, 4)) - Number(deK.slice(0, 4))) * 12 + Number(aK.slice(5, 7)) - Number(deK.slice(5, 7));
  // calc : le résultat de calculer(). Base : la moyenne réelle des mois terminés.
  function projeter(type, rep, calc) {
    const v = calc.vue, P = v.base, S = Math.max(0, Number(P.salaire) || 0), livret = v.patrimoine.livret;
    const reserveDe = (deficit) => (deficit > 0 && livret ? Math.round(livret / deficit * 10) / 10 : null);
    const out = { hyp: {}, reserve: P.depenses > 0 && livret ? Math.round(livret / P.depenses * 10) / 10 : null };
    const note = (k, o) => { out.hyp[k] = o.hyp; return o.v; };
    if (type === 'conges') {
      const jours = note('jours', choix(rep.jours, 5));
      const mois = rep.mois && /^\d{4}-\d\d$/.test(rep.mois) ? rep.mois : moisDecale(v.mc, 4); out.hyp.mois = !rep.mois;
      const parJour = note('par_jour', choix(rep.par_jour, r2(S / 21.67)));
      const total = r2(jours * parJour), n = Math.max(1, moisEntre(v.mc, mois)), parMois = r2(total / n);
      out.res = { jours, mois, mois_lib: moisLabel(mois), par_jour: parJour, total, n, par_mois: parMois,
        epargne_avant: P.pct_epargne, epargne_pendant: P.revenus > 0 ? (P.epargne - parMois) / P.revenus : 0, sans_rien: r2(P.epargne - total) };
    } else if (type === 'baisse') {
      const nouveau = note('salaire', choix(rep.salaire, r2(S * 0.8)));
      const autres = P.revenus - S, rev = r2(nouveau + autres), ep = r2(rev - P.depenses);
      out.res = { salaire: nouveau, revenus: rev, epargne: ep, epargne_pct: rev > 0 ? ep / rev : 0, avant_pct: P.pct_epargne,
        a_reduire: ep < 0 ? r2(-ep) : 0, reduc_plaisir: ep < 0 && P.plaisir > 0 ? Math.min(1, -ep / P.plaisir) : 0,
        reserve: reserveDe(-ep), reserve_sans_salaire: reserveDe(r2(P.depenses - autres)) };
    } else if (type === 'projet') {
      const montantP = note('montant', choix(rep.montant, 1000));
      const deja = note('deja', choix(rep.deja, 0));
      const mois = rep.mois && /^\d{4}-\d\d$/.test(rep.mois) ? rep.mois : moisDecale(v.mc, 12); out.hyp.mois = !rep.mois;
      const n = Math.max(1, moisEntre(v.mc, mois)), parMois = r2(Math.max(0, montantP - deja) / n);
      out.res = { montant: montantP, deja, mois, mois_lib: moisLabel(mois), n, par_mois: parMois, pct: P.revenus > 0 ? parMois / P.revenus : 0, epargne_reste: r2(P.epargne - parMois) };
    }
    return out;
  }

  // ---------- Export Trade Republic (CSV) ----------
  // Solde espèces du compte titres (hors PEA) : somme des montants, frais et impôts ; solde de chaque fin de mois.
  function lireTR(texte) {
    const lignes = texte.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
    const champs = (l) => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
    const h = champs(lignes[0]), ix = (n) => h.indexOf(n);
    const iD = ix('date'), iA = ix('amount'), iF = ix('fee'), iT = ix('tax'), iC = ix('account_type');
    if (iD < 0 || iA < 0 || iC < 0) throw new Error('Ce CSV ne ressemble pas à un export Trade Republic.');
    const rows = lignes.slice(1).map(champs).filter((c) => c[iC] !== 'PEA' && /^\d{4}-\d\d-\d\d/.test(c[iD])).sort((a, b) => (a[iD] < b[iD] ? -1 : 1));
    const n = (x) => (x ? Number(x) : 0);
    let s = 0; const fins = {};
    rows.forEach((c) => { s += n(c[iA]) + n(c[iF]) + n(c[iT]); fins[c[iD].slice(0, 7)] = r2(s); });
    // Argent entré ou sorti du compte-titres et du PEA (virements, paiements par carte), par mois : ce n'est pas un gain de marché
    // Les prélèvements de l'épargne salariale SPIE (Share for you) vont vers un autre placement suivi : ils sont gardés à part (spie)
    const iY = ix('type'), iDs = ix('description'), iCp = ix('counterparty_name'), versements = {}, spie = [];
    if (iY >= 0) lignes.slice(1).map(champs).filter((c) => /^\d{4}-\d\d-\d\d/.test(c[iD]) && /^TRANSFER|^CARD_TRANSACTION/.test(c[iY] || '')).forEach((c) => {
      const mt = r2(n(c[iA]) + n(c[iF]) + n(c[iT]));
      if (/DIRECT_DEBIT/.test(c[iY]) && /\bSPIE\b/i.test((c[iDs] || '') + ' ' + (c[iCp] || '')) && mt < 0) { spie.push({ date: c[iD].slice(0, 10), montant: -mt }); return; }
      const m = c[iD].slice(0, 7); versements[m] = r2((versements[m] || 0) + mt);
    });
    return { date: rows.length ? rows[rows.length - 1][iD].slice(0, 10) : '', solde: r2(s), fins, versements, spie };
  }
  const estTR = (texte) => /"?account_type"?/.test(texte.slice(0, 400)) && /"?transaction_id"?/.test(texte.slice(0, 400));

  // ---------- État du patrimoine net Trade Republic (PDF) ----------
  // Le PDF est lu en mémoire puis oublié : seuls la date, la valeur du PEA, les espèces et les actions du compte-titres sont gardées.
  // Le texte est rangé par ses polices (table ToUnicode) ; les morceaux d'une même hauteur forment une ligne, de gauche à droite.
  const latin = (u8) => { let t = ''; for (let i = 0; i < u8.length; i += 8192) t += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return t; };
  // Objets à flux : { num, dict, debut, fin } (positions dans le fichier)
  function fluxPDF(u8) {
    const t = latin(u8), out = [], re = /(\d+)\s+\d+\s+obj\s*(<<[\s\S]*?>>)\s*stream\r?\n/g;
    let m;
    while ((m = re.exec(t))) {
      const debut = m.index + m[0].length, lg = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(m[2]);
      const fin = lg ? debut + Number(lg[1]) : t.indexOf('endstream', debut);
      out.push({ num: m[1], dict: m[2], debut, fin }); re.lastIndex = fin;
    }
    return out;
  }
  async function lirePDF(buf) {
    const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), donnees = {};
    for (const f of fluxPDF(u8)) {
      const brut = u8.subarray(f.debut, f.fin);
      if (!/\/FlateDecode/.test(f.dict)) { donnees[f.num] = brut; continue; }
      if (/\/Subtype\s*\/Image|\/FontFile/.test(f.dict)) continue;
      try { donnees[f.num] = new Uint8Array(await new Response(new Blob([brut]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); } catch (e) { /* flux illisible : ignoré */ }
    }
    return etatTR(textePDF(u8, donnees));
  }
  // Lignes de texte du PDF ; donnees : { numéro d'objet : octets du flux décompressé }
  function textePDF(u8, donnees) {
    const t = latin(u8), objets = {};
    // Objets simples, et objets rangés dans des flux d'objets (ObjStm)
    let m; const reO = /(\d+)\s+\d+\s+obj\s*([\s\S]*?)endobj/g;
    while ((m = reO.exec(t))) objets[m[1]] = m[2];
    fluxPDF(u8).forEach((f) => {
      if (!/\/Type\s*\/ObjStm/.test(f.dict) || !donnees[f.num]) return;
      const s = latin(donnees[f.num]), prem = Number((/\/First\s+(\d+)/.exec(f.dict) || [])[1]), nb = Number((/\/N\s+(\d+)/.exec(f.dict) || [])[1]);
      const tete = s.slice(0, prem).trim().split(/\s+/).map(Number);
      for (let i = 0; i < nb; i++) objets[tete[2 * i]] = s.slice(prem + tete[2 * i + 1], i + 1 < nb ? prem + tete[2 * i + 3] : s.length);
    });
    // Tables ToUnicode : code (hexadécimal) vers texte
    const cmap = (num) => {
      const s = donnees[num] ? latin(donnees[num]) : '', table = {}, hex = (h) => String.fromCharCode(...(h.match(/.{4}/g) || h.match(/.{2}/g) || []).map((x) => parseInt(x, 16)));
      s.replace(/beginbfchar([\s\S]*?)endbfchar/g, (_, b) => { b.replace(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g, (__, c, u) => { table[parseInt(c, 16)] = hex(u); }); });
      s.replace(/beginbfrange([\s\S]*?)endbfrange/g, (_, b) => { b.replace(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g, (__, a, z, u) => { for (let c = parseInt(a, 16), k = parseInt(u, 16); c <= parseInt(z, 16); c++, k++) table[c] = String.fromCharCode(k); }); });
      return table;
    };
    // Polices : nom de ressource (/F1) vers { table, octets par code }
    const polices = {};
    Object.values(objets).forEach((o) => {
      const fr = /\/Font\s*<<([^>]*)>>/.exec(o); if (!fr) return;
      fr[1].replace(/\/([\w.+-]+)\s+(\d+)\s+\d+\s+R/g, (_, nom, num) => {
        const f = objets[num] || '', tu = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(f);
        polices[nom] = { table: tu ? cmap(tu[1]) : null, deux: /Identity-H|Type0/.test(f) };
      });
    });
    const morceaux = [];
    fluxPDF(u8).forEach((f, page) => {
      if (/\/Type|\/Subtype|\/Length1/.test(f.dict) || !donnees[f.num]) return;
      const s = latin(donnees[f.num]), pile = [];
      let x = 0, y = 0, pol = null, i = 0;
      const ecrire = (octets) => {
        let txt = '';
        if (pol && pol.deux) for (let k = 0; k + 1 < octets.length; k += 2) { const c = octets.charCodeAt(k) * 256 + octets.charCodeAt(k + 1); txt += pol.table && pol.table[c] !== undefined ? pol.table[c] : ''; }
        else for (let k = 0; k < octets.length; k++) { const c = octets.charCodeAt(k); txt += pol && pol.table && pol.table[c] !== undefined ? pol.table[c] : String.fromCharCode(c); }
        morceaux.push({ page: f.num, x, y, txt });
      };
      while (i < s.length) {
        const c = s[i];
        if (c === '(') {
          let prof = 1, o = ''; i++;
          while (i < s.length && prof) {
            const d = s[i];
            if (d === '\\') { const e = s[i + 1]; const sp = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }; if (/[0-7]/.test(e)) { const oc = /^[0-7]{1,3}/.exec(s.slice(i + 1))[0]; o += String.fromCharCode(parseInt(oc, 8)); i += 1 + oc.length; continue; } o += sp[e] || e; i += 2; continue; }
            if (d === '(') prof++; else if (d === ')' && !--prof) { i++; break; }
            o += d; i++;
          }
          pile.push({ s: o });
        } else if (c === '<' && s[i + 1] !== '<') {
          const j = s.indexOf('>', i), h = s.slice(i + 1, j).replace(/\s/g, ''); let o = '';
          for (let k = 0; k < h.length; k += 2) o += String.fromCharCode(parseInt((h.slice(k, k + 2) + '0').slice(0, 2), 16));
          pile.push({ s: o }); i = j + 1;
        } else if (c === '[' || c === ']') { pile.push({ op: c }); i++; }
        else if (/\s/.test(c)) i++;
        else {
          const m2 = /^[^\s()<>[\]/]+|^\/[^\s()<>[\]/]*/.exec(s.slice(i, i + 64)); const tok = m2 ? m2[0] : c; i += tok.length || 1;
          if (/^[-+.\d]/.test(tok) || tok[0] === '/') { pile.push({ v: tok }); continue; }
          const args = pile.splice(0);
          if (tok === 'Tf') pol = polices[(args[0] && args[0].v || '').slice(1)] || null;
          else if (tok === 'Tm') { x = Number(args[4] && args[4].v); y = Number(args[5] && args[5].v); }
          else if (tok === 'Td' || tok === 'TD') { x += Number(args[0] && args[0].v); y += Number(args[1] && args[1].v); }
          else if (tok === 'Tj' || tok === "'" || tok === '"') { const a = args.filter((q) => q.s !== undefined).pop(); if (a) ecrire(a.s); }
          else if (tok === 'TJ') ecrire(args.filter((q) => q.s !== undefined).map((q) => q.s).join(''));
        }
      }
    });
    // Lignes : même page, même hauteur (à 2 points près), de gauche à droite
    const lignes = [];
    morceaux.filter((q) => q.txt.trim()).forEach((q) => {
      let l = lignes.find((L) => L.page === q.page && Math.abs(L.y - q.y) < 2);
      if (!l) { l = { page: q.page, y: q.y, m: [] }; lignes.push(l); }
      l.m.push(q);
    });
    return lignes.map((l) => l.m.sort((a, b) => a.x - b.x).map((q) => q.txt.trim()).join(' ').replace(/\s+/g, ' '));
  }
  // Chiffres de l'état du patrimoine : { date, pea, especes, titres }
  function etatTR(lignes) {
    const tout = lignes.join('\n');
    if (!/PATRIMOINE NET/i.test(tout)) throw new Error('Ce PDF n’est pas un « État du patrimoine net » de Trade Republic.');
    const nb = (x) => r2(Number(x.replace(/[\s\u00a0\u202f.]/g, '').replace(',', '.')));
    const montant = /(-?\d[\d\s\u00a0\u202f.]*,\d\d)(?:\s*EUR)?\s*$/;
    // Première ligne qui porte ce titre ET finit par un montant (les en-têtes de section n'en ont pas)
    const val = (re, ls) => { const l = (ls || lignes).find((q) => re.test(q) && montant.test(q)); return l ? nb(montant.exec(l)[1]) : 0; };
    const d = /PATRIMOINE NET[\s\S]{0,40}?au\s+(\d\d)\.(\d\d)\.(\d{4})/i.exec(tout) || /DATE\s+(\d\d)\.(\d\d)\.(\d{4})/.exec(tout);
    if (!d) throw new Error('Date introuvable dans ce PDF.');
    // Seules les lignes du tableau « Portefeuille » comptent (avant TOTAL)
    const fin = lignes.findIndex((q) => /^TOTAL\b/i.test(q)), tab = fin > 0 ? lignes.slice(0, fin) : lignes;
    const pv = (re) => val(re, tab);
    // Placements du compte-titres : chaque ligne du tableau autre que le PEA et les espèces (Compte-Titres, Obligataire, Wallet Crypto…)
    const deb = tab.findIndex((q) => /^PORTEFEUILLE\b/i.test(q)), lignesTab = (deb >= 0 ? tab.slice(deb + 1) : tab).filter((q) => montant.test(q) && /^[A-Za-zÀ-ÿ]/.test(q));
    const autres = lignesTab.filter((q) => !/^Plan d.?[ÉE]pargne en Actions/i.test(q) && !/^Esp[èe]ces\b/i.test(q)).reduce((s, q) => s + nb(montant.exec(q)[1]), 0);
    const res = { date: d[3] + '-' + d[2] + '-' + d[1], pea: pv(/^Plan d.?[ÉE]pargne en Actions/i), especes: pv(/^Esp[èe]ces\b/i), titres: r2(autres), total: val(/^TOTAL\b/i) };
    if (Math.abs(res.pea + res.especes + res.titres - res.total) > 0.02) throw new Error('Les montants de ce PDF ne tombent pas juste avec son total : rien n’a été changé.');
    return res;
  }

  // ---------- Remise à jour annuelle des montants de référence ----------
  // Propose des montants à partir des 12 derniers mois terminés. `coche` : appliqué par défaut.
  function proposer(bundle) {
    const refs = bundle.references, ops = bundle.operations;
    const exp = bundle.export || ops.reduce((m, o) => (o.date > m ? o.date : m), '');
    const mt = moisDecale(exp.slice(0, 7), -1), debut = moisDecale(mt, -11);
    const dans = (o) => o.mois >= debut && o.mois <= mt;
    const somme12 = (poste) => r2(-ops.filter((o) => dans(o) && o.poste === poste).reduce((s, o) => s + Number(o.montant), 0));
    const recu12 = (poste) => -somme12(poste);
    const dernierMois = (poste) => { for (let m = mt; m >= debut; m = moisDecale(m, -1)) { const v = r2(-ops.filter((o) => o.mois === m && o.poste === poste).reduce((s, o) => s + Number(o.montant), 0)); if (v > 0) return { v, m }; } return null; };
    const periode = moisLabel(debut) + ' à ' + moisLabel(mt);
    const out = [];
    const P = (r, propose, base, coche) => { if (propose === null || !isFinite(propose)) return; out.push({ id: r.id, type: r.type, poste: r.poste, actuel: Number(r.montant), propose: r2(propose), base, coche: coche && Math.abs(r2(propose) - Number(r.montant)) >= 0.01 }); };
    refs.forEach((r) => {
      if (r.type === 'Revenu') {
        if (r.id === 'rev_sal') P(r, recu12('Salaire') / 12, 'Moyenne des salaires versés de ' + periode, true);
        else if (r.id === 'rev_caf') { const l = ops.filter((o) => o.poste === 'CAF' && o.montant > 0).sort((a, b) => (a.date < b.date ? 1 : -1))[0]; if (l) P(r, Number(l.montant), 'Dernier versement (' + l.jour + ')', true); }
        else if (r.id === 'rev_al') P(r, recu12('Action Logement') / 12, 'Total reçu de ' + periode + ', divisé par 12', true);
      } else if (r.type === 'Charge fixe') {
        if (r.id === 'sport' || r.id === 'prime') {
          // Abonnement récent : pas assez d'historique pour une moyenne fiable
          const mois = new Set(ops.filter((o) => dans(o) && o.poste === r.poste && o.montant < 0).map((o) => o.mois)).size;
          if (r.id === 'prime' ? mois >= 1 : mois >= 10) P(r, somme12(r.poste) / 12, 'Total payé de ' + periode + ', divisé par 12', true);
        }
        else { const d = dernierMois(r.poste); if (d) P(r, d.v, 'Montant passé en ' + moisLabel(d.m), true); }
      } else if (r.type === 'Charge variable' || r.type === 'Loisir') {
        P(r, somme12(r.poste) / 12, 'Moyenne réelle de ' + periode + ' (seuil à décider)', false);
      } else if (r.type === 'Enveloppe annuelle') {
        const c = somme12(r.poste);
        if (r.id === 'entretien') P(r, c * 0.9, 'Cumul de ' + periode + ' (' + String(c.toFixed(2)).replace('.', ',') + ' €) moins 10 %', true);
        else P(r, c, 'Cumul net de ' + periode, r.id === 'sante');
      }
    });
    return { periode, lignes: out };
  }

  // ---------- Zip (export bancaire compressé) ----------
  async function lireZip(buf) {
    const v = new DataView(buf), u8 = new Uint8Array(buf);
    let p = 0;
    while (p + 30 <= u8.length && v.getUint32(p, true) === 0x04034b50) {
      const meth = v.getUint16(p + 8, true), flags = v.getUint16(p + 6, true);
      let taille = v.getUint32(p + 18, true);
      const nl = v.getUint16(p + 26, true), xl = v.getUint16(p + 28, true);
      const nom = new TextDecoder().decode(u8.subarray(p + 30, p + 30 + nl));
      const deb = p + 30 + nl + xl;
      if (flags & 8 && taille === 0) taille = tailleDepuisCentral(v, u8, nom);
      const data = u8.subarray(deb, deb + taille);
      if (/\.csv$/i.test(nom)) {
        if (meth === 0) return { nom, texte: new TextDecoder('utf-8').decode(data) };
        if (meth === 8) {
          const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          return { nom, texte: await new Response(s).text() };
        }
        throw new Error('Compression du zip non prise en charge.');
      }
      p = deb + taille;
    }
    throw new Error('Pas de fichier CSV dans ce zip.');
  }
  function tailleDepuisCentral(v, u8, nom) {
    for (let p = u8.length - 22; p >= 0; p--) if (v.getUint32(p, true) === 0x06054b50) {
      let c = v.getUint32(p + 16, true);
      while (v.getUint32(c, true) === 0x02014b50) {
        const nl = v.getUint16(c + 28, true), n = new TextDecoder().decode(u8.subarray(c + 46, c + 46 + nl));
        if (n === nom) return v.getUint32(c + 20, true);
        c += 46 + nl + v.getUint16(c + 30, true) + v.getUint16(c + 32, true);
      }
      break;
    }
    return 0;
  }

  // Renomme des postes partout (montants de référence, opérations, règles), une seule fois par renommage
  function renommerPostes(bundle, paires) {
    const faits = new Set(bundle.renommages || []), aFaire = paires.filter(([a, b]) => !faits.has(a + '>' + b));
    if (!aFaire.length) return bundle;
    const ren = (x) => { const p = aFaire.find(([a]) => x && x.poste === a); return p ? Object.assign({}, x, { poste: p[1] }) : x; };
    const l = (k) => (bundle[k] || []).map(ren);
    return Object.assign({}, bundle, { references: l('references'), operations: l('operations'), regles: l('regles'), regles_auto: l('regles_auto'), regles_perso: l('regles_perso'),
      renommages: [...faits, ...aFaire.map(([a, b]) => a + '>' + b)] });
  }

  // Montants de référence corrigés à la demande, une seule fois chacun
  function ajusterReferences(bundle, liste) {
    const faits = new Set(bundle.ajustements || []), aFaire = liste.filter((a) => !faits.has(a.cle));
    if (!aFaire.length) return bundle;
    const refs = bundle.references.map((r) => { const a = aFaire.find((x) => x.id === r.id); return a ? Object.assign({}, r, { montant: a.montant, note: a.note }) : r; });
    return Object.assign({}, bundle, { references: refs, ajustements: [...faits, ...aFaire.map((a) => a.cle)] });
  }

  const api = { partsDuReste, REPARTITION_DEFAUT, renommerPostes, ajusterReferences, lireExport, importer, reclasser, calculer, projeter, moisLabel, proposer, lireZip, postes, marchand, nomLisible, nomCourt, entiers, migrerEpargneCalendaire, EPARGNE, lireTR, estTR, lirePDF, textePDF, etatTR };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Moteur = api;
})(typeof window !== 'undefined' ? window : globalThis);
