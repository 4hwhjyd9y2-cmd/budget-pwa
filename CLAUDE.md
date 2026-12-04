# Budget : guide de reprise

Ce fichier permet à quelqu'un (ou à Claude) de reprendre l'appli sans l'historique des échanges qui l'ont construite. À lire en entier avant de modifier quoi que ce soit.

## En bref

- **Quoi** : une appli web installable sur iPhone (PWA) pour suivre un budget personnel à partir des exports du compte bancaire (CSV ou zip) et, en option, de l'export Trade Republic.
- **Où** : hébergée sur GitHub Pages depuis la branche `main` de ce dépôt. Chaque push sur `main` met l'appli à jour en une à deux minutes.
- **Sans serveur, sans dépendance** : HTML, CSS et JavaScript simples, aucun outil de build, aucune bibliothèque externe.
- **Les données ne sont jamais dans le dépôt.** Elles vivent dans le `localStorage` du téléphone (clé `budget-donnees`). Le dépôt est public : il ne doit contenir ni montant personnel, ni nom de personne, ni libellé bancaire, ni règle nominative.
- **Langue** : tout est en français (interface, code, commentaires, messages de commit).

## Fichiers

| Fichier | Rôle |
|---|---|
| `index.html` | Structure des 5 onglets, feuille de style (style iOS), en-têtes PWA et Content-Security-Policy. |
| `moteur.js` | Toute la logique : lecture des exports, classement, calculs, répartition réelle, projections, patrimoine, remise à jour annuelle. Aucun accès au DOM. Exposé en `window.Moteur` (et `module.exports` sous Node). |
| `dash-shim.js` | Socle de l'appli : stockage local, import, sauvegarde chiffrée, messages avec annulation, feuilles (dialogues), et le petit système `dash.draw(nom, fonction)` qui redessine chaque zone `data-draw="nom"`. Exposé en `window.App`. |
| `vues.js` | Dessin de tous les écrans, à partir de `App.calc().vue`. |
| `sw.js` | Service worker : réseau d'abord, cache en secours. **Incrémenter `VERSION` à chaque mise en ligne.** |
| `tests/` | Tests du moteur sur des données inventées : ouvrir `tests/index.html` (ou `node tests/moteur.test.js`). À relancer avant chaque mise en ligne. |
| `.gitignore` | Exclut `*.json` (sauf le manifeste), `*.csv`, `*.xlsx`, `.claude/`. Ne pas l'affaiblir. |

Attention à l'ordre dans `vues.js` : `dash.draw(nom, fonction)` exécute la fonction tout de suite. Une fonction définie plus bas dans le fichier doit donc être appelée dans une fonction fléchée (`clic: () => pageProj()`), pas passée directement.

## Les écrans

Cinq onglets, une question chacun. Un écran porte un seul grand chiffre ; le détail s'ouvre en touchant une ligne (page poussée).

1. **Ce mois-ci** (combien je peux encore dépenser) : « Tu peux dépenser », calculé à partir du solde du compte (voir Règles de calcul), et par jour ; ligne « Sur ton compte » qui ouvre le calcul ligne par ligne, les prélèvements attendus (toucher l'un d'eux : « pas ce mois-ci »), les rentrées exceptionnelles du mois (« Ajouter à l'épargne ») et le coussin. Sans solde dans les relevés, l'ancien chiffre « Il te reste à dépenser » (reste des plafonds) le remplace. Puis le bouton « Je veux acheter… », les alertes éventuelles (montant à virer, opérations à classer, charges fixes à vérifier) et « Où tu en es » : Loisirs, Charges variables, Enveloppes, qui restent des repères (chacun ouvre le détail de ses postes).
2. **Épargne** (combien dois-je virer aujourd'hui) : « À virer aujourd'hui » = somme des restes à virer des 3 derniers mois terminés. Puis « Mois par mois » : le mois en cours (gris, prévu : la fin de mois prévue) et les 3 derniers mois terminés ; chaque mois ouvre son calcul (mois terminé, et mois en cours après le salaire : il part de l’« Objectif d’épargne » puis ajoute les écarts au budget, loisirs et variables, charges fixes, enveloppes hors caisse, rentrées, manque du mois d’avant ; même total que revenus moins dépenses, `objectif`, `plafonds`, `fixes_prevues`, `sous_fixes` dans `calcul`), ses virements comptés (« Mouvements d’épargne », retraits compris, s’il y en a) et, pour le dernier mois terminé, ses plafonds et charges fixes. Un mois terminé qui a des retraits d’épargne les montre à part : « Le mois finit à » (sans les retraits), puis « Retiré de l’épargne », « Viré vers l’épargne » et « Reste à virer », « Viré en plus » ou « Il manque ». Interrupteurs : « Reporter sur [mois suivant] » sur le dernier mois terminé quand il finit dans le rouge ou avec des virements en trop (et sur le mois en cours après l'arrivée du salaire), « Je ne le vire pas » sur un mois qui a un reste à virer. Le premier mois suivi montre « Argent d'avant le budget » : le solde du départ. Puis la caisse des enveloppes et **Et si…** (3 projections, réponses gardées dans `localStorage['budget-proj']`).
3. **Patrimoine** (ce que j'ai) : valeur nette, puis « Variation en [dernier mois terminé] » en 3 lignes (Mis de côté, Prêt remboursé, Marchés ; toucher le titre ouvre « Mois par mois »), puis les comptes (Livret A, PEA, Trade Republic, Share for you SPIE, prêt étudiant). Plus de compte courant.
4. **Opérations** : recherche, mois en cours / mois terminé / tout, menu des catégories, reclassement d'une opération (option « toujours classer ce marchand ici » ; pour un virement d'épargne, « Compte pour » un autre mois de la liste).
5. **Réglages** : « Mon budget de [mois en cours] » (revenus du mois, charges fixes, « Reste à partager », puis Charges variables, Enveloppes et Loisirs avec leur pourcentage du reste, et l’« Objectif d’épargne »), mêmes chiffres que Ce mois-ci, puis « [Mois] laisse à ce jour » (ou « Épargne prévue » avant le salaire), le chiffre de la page du mois dans Épargne ; la page Revenus montre d’abord les revenus du mois (salaire du mois d’avant, CAF, Action Logement, reçus ou attendus, `vue.revenus_detail`), puis ceux d’un mois normal ; le budget d'un mois normal (revenus de référence) est sur la page « Un mois normal ». Chaque famille ouvre sa page : « Part du reste » (en %) et la part de chaque poste dans le groupe (les enveloppes gardent leurs plafonds annuels). Puis « Ma répartition 50 / 30 / 20 », « Mes données » (import, sauvegarde), « Classement et calculs ». Une ligne = un titre et une valeur.

Un point rouge sur l'onglet Épargne signale un virement à faire ; un point orange sur Réglages, une sauvegarde à faire.

## Règles d'affichage (à respecter)

- **Une seule lecture de ligne** : dépensé sur budget à gauche, ce qu'il reste à droite (« restants » ou « de trop »).
- **Un total affiché est la somme des lignes affichées.** Les écrans passent par `vueMois()` (`vues.js`) et `Moteur.entiers()` : euros entiers dont la somme tombe juste. Ne pas arrondir un total à part.
- **Rien n'est coupé** : `ajuster()` raccourcit un nom d'opération mot par mot (`Moteur.nomCourt`, le libellé complet reste dans la fiche) et rétrécit un autre titre trop long. Les sous-titres tiennent sur une ligne : les garder courts.
- **Zones à toucher d'au moins 44 px** (boutons, segments, champs).
- **Avant d'ajouter une fonction**, décider dans quel onglet elle va et ce qu'elle remplace ; ne pas l'empiler en bas d'un écran.
- Vérifier à 375 px de large : aucun texte coupé, aucune ligne sur deux lignes, aucun débordement.

## Modèle de données (`localStorage['budget-donnees']`)

```js
{
  version: 2,
  references: [{ id, type, poste, montant, note }],
  // type : 'Revenu' | 'Charge fixe' | 'Charge variable' | 'Loisir' | 'Enveloppe annuelle'
  // ids attendus par le moteur : rev_sal, rev_caf, rev_al (revenus) ; sport, prime (charges fixes à rythme particulier) ;
  // part_loisirs, env_mois (lignes calculées, affichées dans Règles)
  operations: [{ id, date, mois: 'AAAA-MM', jour, libelle, montant, bloc, poste, src, mois_epargne, vers_epargne }],   // mois_epargne : facultatif, mois pour lequel compte un virement d'épargne
  // vers_epargne : facultatif, rentrée exceptionnelle ajoutée tout de suite à l'épargne du mois
  // bloc : 'Revenus' | 'Charges fixes' | 'Charges variables' | 'Loisirs' | 'Enveloppes' | 'Exceptionnel' | 'Interne' | 'Hors budget' | 'Non classé'
  regles_auto: [{ motif, sens, montant, mois, max, bloc, poste }],   // règles personnelles (expressions régulières sur le libellé)
  regles_perso: [{ marchand, bloc, poste }],                         // créées par « toujours classer ce marchand ici »
  regles: [...],                                                     // texte des règles affichées dans Réglages
  suivi_depuis: 'AAAA-MM',            // premier mois du budget actuel (report et caisse partent de là)
  repartition: { variables, enveloppes, loisirs },   // % du reste (défaut 30 / 25 / 35) ; l'épargne prend le reste
  coussin,                                  // somme toujours gardée sur le compte (défaut 0)
  fixes_sautes: { 'AAAA-MM': [idReference] },   // charges fixes « pas ce mois-ci »
  reporter: { 'AAAA-MM': true | false },    // reporter l'écart négatif de ce mois sur l'objectif du suivant (défaut : oui, sauf le premier mois suivi)
  non_vires: { 'AAAA-MM': 'AAAA-MM' },      // « Je ne le vire pas » : le reste à virer du mois redevient dépensable à partir du mois noté
  coussin_min, soldes: { 'AAAA-MM-JJ': solde },   // coussin_min : ancien seuil, ne sert plus qu'aux projections ; deficits_laisses (ancien « laisser filer ») est ignoré
  migrations: ['epargne-calendaire'],              // corrections déjà appliquées une fois
  patrimoine: { livret: { valeur, date, taux }, pea: [{ date, valeur }], tr: { date, solde, fins, versements, spie: [{ date, montant }], titres, actions: [{ date, valeur }] }, spie: { valeurs: [{ date, valeur }], abondements: [{ date, montant }] }, pret: { capital, date, taux, mensualite, debut } },
  renommages: [], ajustements: [], export, maj
}
```

Les règles nominatives sont dans `regles_auto`, donc uniquement sur le téléphone. Ne jamais les recopier dans le code.

## Ordre de classement d'une opération (`classer`)

1. Règle « marchand » mémorisée (`regles_perso`).
2. Virement sortant que la banque classe en épargne : poste « Virement d'épargne ».
3. Règles des données (`regles_auto`), puis règles génériques du code (titres-restaurant exclus, livret, remboursements santé, retraits, paiement en devise).
4. Virement de ou vers une personne : toujours « Non classé », à classer à la main.
5. Historique appris (marchand classé à 80 % dans le même poste).
6. Catégorie de la banque (`CAT_BANQUE`), sauf pour les marchands généralistes.
7. Sinon : « Non classé ».

Un import ne reclasse jamais une opération déjà connue (clé date + libellé + montant). L'historique plus ancien que l'export est gardé.

## Règles de calcul

- **Mois** : mois civil. Le salaire versé en fin de mois compte pour le mois suivant. Le « mois terminé » est celui qui précède le mois de l'export.
- **Reste du mois** : revenus du mois (salaire, CAF, Action Logement, sans les rentrées exceptionnelles) − charges fixes de référence. Il se partage en pourcentages (`partsDuReste`, défaut 30 % charges variables, 25 % enveloppes, 35 % loisirs, l'épargne prend le reste, 10 %). Le budget d'un mois normal (`vue.normal`) applique les mêmes pourcentages aux revenus de référence.
- **Plafonds du mois** : chaque groupe reçoit son pourcentage du reste du mois et le répartit entre ses postes au prorata de leurs montants de référence (ces montants ne sont que des poids ; la page du groupe dans Réglages les règle en %).
- **Enveloppes** : plafond annuel, de janvier à décembre. La caisse des enveloppes reçoit chaque mois sa part du reste (25 % par défaut) et paie les enveloppes ; si elle passe sous zéro, le trou sort de l'épargne du mois et la caisse repart de zéro. La part du mois en cours compte dès le 1er du mois, comme pour un mois terminé : la caisse affichée (et le trou de la prévision) est celle de la fin du mois, dépenses connues comprises. Elle se lit donc comme la ligne Enveloppes de « Ce mois-ci » plus la caisse de fin du mois terminé.
- **Virement d'épargne** du mois terminé = tout ce que le mois laisse sur le compte : revenus − charges fixes passées − loisirs et charges variables dépensés − part des enveloppes − trou de la caisse + rentrées exceptionnelles + hors budget et non classé + mouvements internes (retraits d'épargne compris) + report. Ainsi la chaîne des mois suit le solde réel. Le premier mois suivi reçoit en report l'argent d'avant le budget (`depart` : solde de fin du mois précédent, moins le salaire déjà reçu pour ce mois, moins le coussin). Mois civil : un envoi vers l'épargne compte pour le mois de sa date, ou pour le mois auquel il est rattaché (`mois_epargne`, choisi dans Opérations). « Déjà viré » ne compte que les envois. À l’écran (mois terminés, et mois en cours après le salaire), les retraits sortent des mouvements internes pour s’afficher avec les virements (`chiffresMois`, `vues.js`) : le résultat est le même, seule la lecture change. En argent réel (calcul des mois terminés), un mois négatif ou un virement en trop passe toujours au mois suivant, et un reste à virer reste sur son mois. Deux choix, sans toucher à ce calcul en argent réel : « Reporter » (`reporter`) décide si l'écart du dernier mois terminé change l'objectif d'épargne du mois en cours ; non reporté, l'objectif reste entier et l'écart se rattrape sur ce que tu peux dépenser. « Je ne le vire pas » (`non_vires`) enlève le reste à virer d'un mois et le fait entrer comme « Gardé pour dépenser » dans le mois noté, hors objectif. Plus de « laisser filer ».
- **Tu peux dépenser** (`vue.dispo`) : solde du dernier relevé + CAF et Action Logement encore attendues − charges fixes encore attendues (sauf « pas ce mois-ci ») − épargne à virer des mois terminés − épargne du mois à garder (sa part épargne + report s'il est reporté + rentrées ajoutées − déjà viré, jamais négative) − caisse des enveloppes si positive − coussin. Quand rien d'autre ne passe sur le compte, il vaut le reste des plafonds (`vue.reste_budget`). Dès que le salaire du mois suivant est arrivé (`bascule`), le grand chiffre reste celui du mois en cours seul (`dispo.mois` : solde moins ce salaire, sans les charges ni la part du mois suivant) ; le chiffre complet (`dispo.valeur`) vaut jusqu'à la fin du mois suivant : le mois en cours garde pour l'épargne ce qu'il a laissé, le mois suivant réserve ses charges fixes, sa part épargne et sa part des enveloppes. Une épargne à garder négative (virement en avance, manque reporté) n'est jamais ajoutée au chiffre : ce que tu dépenses en moins la rattrape (`calcul.retenu`).
- **Épargne par mois** (`vue.epargne_mois`, `vue.a_virer`) : le mois en cours (prévision = part épargne + report + rentrées ajoutées + rattrapé + dépassement à ce jour ; après la bascule, ce que le mois a laissé), puis les 3 derniers mois terminés, pas avant `suivi_depuis`.
- **Répartition réelle (repère 50 / 30 / 20)** : moyenne des mois terminés (12 au plus) et mois dernier. Obligations = charges fixes, charges variables, enveloppes de santé et d'entretien. Plaisir = loisirs, autres enveloppes, hors budget (voyages). Épargne = revenus − dépenses. Les revenus exceptionnels, les mouvements internes et les opérations non classées ne comptent pas.
- **Projections** : partent de cette moyenne réelle (revenus, dépenses, épargne, salaire moyen), ou du budget de référence tant qu'aucun mois n'est terminé. La durée couverte se calcule sur le Livret A.
- **Patrimoine** : Livret A = valeur saisie, virements vus sur le compte courant, intérêts estimés au 1er janvier ; Trade Republic = espèces + actions du compte-titres (`tr.titres`, venues du PDF) ; dette du prêt recalculée chaque mois. Variation d'un mois terminé (`patrimoine.bouges`) : Mis de côté = virements vers le Livret A + versements Trade Republic et PEA (`tr.versements`, lus dans l'export CSV : types TRANSFER_* et CARD_TRANSACTION) ; Prêt remboursé = baisse de la dette sur le mois (`detteAu(m)` est la dette avant la mensualité du mois, la fin du mois est donc `detteAu(m + 1)`) ; Marchés = le reste. Share for you SPIE (épargne salariale) : dernière valeur saisie (`spie.valeurs`) plus les prélèvements SPIE vus dans l'export Trade Republic après elle (`tr.spie`, prélèvements directs dont le libellé contient SPIE, hors `tr.versements` : un déplacement entre placements) ; sans valeur saisie, le total versé. L'abondement de l'année (`spie.abondements`, un par an) compte dans Mis de côté de son mois. Le PEA et les actions (`tr.actions`, une valeur datée par import du PDF) doivent avoir une valeur à 10 jours au plus de la fin du mois d'avant et du mois, sinon Marchés est « Pas encore connu » et l'écran dit ce qui manque. La courbe (`courbe`) est toujours calculée mais n'est plus affichée.

Après toute modification de calcul, vérifier la cohérence entre les pages : recalculer à partir des opérations brutes et comparer à ce que chaque écran affiche. Toute nouvelle règle reçoit son test.

## Corriger des données déjà sur le téléphone

Les données existent seulement sur l'appareil. Trois mécanismes, appliqués une seule fois chacun au chargement (`dash-shim.js`) : `renommerPostes` (liste `RENOMMAGES`), `ajusterReferences` (liste `AJUSTEMENTS`) et `migrerEpargneCalendaire` (passage au mois civil : chaque ancien envoi fait du 1er au 10 est rattaché au mois d'avant, pour que l'historique ne change pas ; noté dans `migrations`).

## Sauvegarde, import, sécurité

- Sauvegarde : fichier JSON, chiffré si un mot de passe est donné (AES-GCM, clé dérivée par PBKDF2). Toute modification peut être annulée depuis le message qui la confirme.
- Import : sauvegarde (`.json`), export bancaire (`.zip` ou `.csv`), export Trade Republic (`.csv`, solde espèces et ses fins de mois), « État du patrimoine net » Trade Republic (`.pdf`, lu par `Moteur.lirePDF` sans bibliothèque : valeur du PEA, espèces, placements du compte-titres dans `tr.titres` (toutes les autres lignes du tableau Portefeuille : actions, obligataire, crypto) ; un PDF plus ancien complète `tr.actions` sans remplacer la valeur du jour ; refusé si les montants ne tombent pas juste avec le total ; le PDF n'est pas gardé).
- Aucun texte importé n'est inséré comme HTML : uniquement `textContent`. CSP stricte (`script-src 'self'`), aucun script ni police hébergés ailleurs.

## Tester en local

Servir le dossier avec un serveur statique, par exemple `python -m http.server 8768`, puis ouvrir `http://localhost:8768/` (appli) ou `http://localhost:8768/tests/index.html` (tests). Pour voir les écrans sans données réelles, charger le jeu inventé des tests dans `localStorage['budget-donnees']`. Vérifier sur une largeur d'iPhone (375 px). Thème sombre seul depuis le 27/11/2026 : l'appli passe sous l'encoche (`black-translucent`, heure écrite en blanc). Style iOS 26 : halo de couleur par onglet (`body[data-tab]`, chaud si `data-etat="trop"`), cartes en verre, dégradé `--grad`.

## Mettre en ligne

1. Lancer les tests : tout doit être juste.
2. Vérifier que rien de personnel n'est suivi par git (`git status`, puis chercher montants et noms avec `git grep`).
3. Incrémenter `VERSION` dans `sw.js`.
4. Commit (message en français) puis push sur `main`.
5. Sur l'iPhone : fermer complètement l'appli puis la rouvrir.

## Façon de travailler avec le propriétaire

- Montrer une maquette ou des captures (largeur iPhone) et attendre son accord avant de construire ou de mettre en ligne.
- Style natif iOS : listes groupées, carrés d'icône colorés, feuilles qui montent du bas, pages poussées, barre d'onglets en verre. Pas de tableaux type tableur.
- Chaque chiffre affiché doit dire ce qu'il est (réel ou budget) et tomber juste avec les autres pages.
- Pas de conseil d'investissement personnalisé : donner les faits et les ordres de grandeur, il décide.
