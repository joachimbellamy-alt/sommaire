/* ============================================================
   Application élève — création et révision fusionnées
   Stockage : localStorage, clé "memo_supports_v2"
   ============================================================ */

let supports = [];
let supportActif = null;
let vueActuelle = 'accueil';

let zoomLevel = 1, imgNaturalW = 0, imgNaturalH = 0;
let startX, startY, currentRect, drawing = false;
let etatRevision = null;
let toastTimer = null;

const CLICK_THRESHOLD = 6;
const INTERVALLES = [0, 1, 3, 7, 16]; // jours avant prochaine révision (Mode simple, Leitner), indexé sur (boîte - 1)

// Palette iOS pour les zones image — 8 couleurs distinctes et accessibles
const COULEURS_ZONES = [
    { bord: '#007AFF', fond: 'rgba(0,122,255,0.06)' },   // Bleu
    { bord: '#34C759', fond: 'rgba(52,199,89,0.06)' },    // Vert
    { bord: '#FF9500', fond: 'rgba(255,149,0,0.06)' },    // Orange
    { bord: '#AF52DE', fond: 'rgba(175,82,222,0.06)' },   // Violet
    { bord: '#FF2D55', fond: 'rgba(255,45,85,0.06)' },    // Rose
    { bord: '#5AC8FA', fond: 'rgba(90,200,250,0.06)' },   // Bleu ciel
    { bord: '#FF3B30', fond: 'rgba(255,59,48,0.06)' },    // Rouge
    { bord: '#5856D6', fond: 'rgba(88,86,214,0.06)' },    // Indigo
];

/* ── Couleur des cadres de zones ──
   Par défaut ("Auto"), chaque zone prend une couleur selon son numéro. On peut
   aussi choisir une couleur : elle s'applique aux prochaines zones tracées, ou
   à la zone sélectionnée. Stockée dans zone.couleur (absente = Auto). */
const CHOIX_COULEURS_ZONE = [
    { nom: 'Bleu', hex: '#007AFF' }, { nom: 'Bleu ciel', hex: '#5AC8FA' },
    { nom: 'Indigo', hex: '#5856D6' }, { nom: 'Violet', hex: '#AF52DE' },
    { nom: 'Rose', hex: '#FF2D55' }, { nom: 'Rouge', hex: '#FF3B30' },
    { nom: 'Orange', hex: '#FF9500' }, { nom: 'Vert', hex: '#34C759' },
    { nom: 'Noir', hex: '#1C1C1E' }
];
const CLE_COULEUR_ZONE = 'memo_couleur_zone';
let couleurZoneChoisie = '';
try { couleurZoneChoisie = localStorage.getItem(CLE_COULEUR_ZONE) || ''; } catch (e) { /* tant pis */ }

function couleurDeZone(z, i) {
    if (!z || !/^#[0-9A-Fa-f]{6}$/.test(z.couleur || '')) return COULEURS_ZONES[i % COULEURS_ZONES.length];
    const n = parseInt(z.couleur.slice(1), 16);
    return { bord: z.couleur, fond: 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',0.06)' };
}

// La couleur à donner à une zone que l'on vient de tracer.
function avecCouleurChoisie(zone) {
    if (couleurZoneChoisie) zone.couleur = couleurZoneChoisie;
    return zone;
}

/* ---------------- Algorithme SM-2 (façon Anki) — utilisé en Mode complet ---------------- */

function qualiteSM2(bon, confiance) {
    if (!bon) return 0; // "Again"
    if (confiance === 'aucune') return 3; // bonne réponse mais incertaine : limite du seuil de passage
    if (confiance === 'incertain') return 4; // "Good"
    return 5; // "Easy"
}

function initialiserSM2(etat) {
    if (etat.easeFactor === undefined) etat.easeFactor = 2.5;
    if (etat.repetitions === undefined) etat.repetitions = Math.max(0, (etat.box || 1) - 1);
    if (etat.intervalle === undefined) etat.intervalle = INTERVALLES[Math.max(0, (etat.box || 1) - 1)] || 1;
}

function appliquerSM2(etat, qualite) {
    initialiserSM2(etat);
    const today = todayStr();
    const bonneReponse = qualite >= 4; // satisfaisant ou très bonne maîtrise

    // ── Phase d'apprentissage ──────────────────────────────────────────
    // La carte reste en apprentissage tant qu'elle n'a pas été correctement
    // rappelée sur au moins 2 JOURS CALENDAIRES DIFFÉRENTS.
    // Ceci garantit qu'une information a survécu au sommeil au moins une fois.
    if (!etat.joursReussis) etat.joursReussis = [];

    if (bonneReponse) {
        // Ajouter le jour courant s'il est nouveau
        if (!etat.joursReussis.includes(today)) {
            etat.joursReussis.push(today);
            // Garder seulement les 10 derniers (éviter accumulation)
            if (etat.joursReussis.length > 10) etat.joursReussis.shift();
        }
    } else {
        // Mauvaise réponse : réinitialiser le compteur de jours
        etat.joursReussis = [];
        etat.repetitions = 0;
    }

    const joursDistincts = etat.joursReussis.length;
    const diplome = joursDistincts >= 2; // a survécu au sommeil au moins une fois

    if (!diplome) {
        // ── Phase 1 : apprentissage — intervalles courts bridés ──
        if (!bonneReponse) {
            etat.intervalle = 1;          // Insuffisant/Fragile → demain
        } else if (qualite === 4) {
            etat.intervalle = 2;          // Satisfaisant → dans 2 jours
        } else {
            etat.intervalle = 3;          // Très bonne maîtrise → dans 3 jours max
        }
    } else {
        // ── Phase 2 : SM-2 normal ────────────────────────────────────
        if (qualite < 3) {
            etat.repetitions = 0;
            etat.intervalle = 1;
        } else {
            if (etat.repetitions === 0) etat.intervalle = 1;
            else if (etat.repetitions === 1) etat.intervalle = 6;
            else etat.intervalle = Math.round(etat.intervalle * etat.easeFactor);
            etat.repetitions += 1;
        }
        etat.easeFactor = etat.easeFactor + (0.1 - (5 - qualite) * (0.08 + (5 - qualite) * 0.02));
        if (etat.easeFactor < 1.3) etat.easeFactor = 1.3;
    }

    etat.nextDue = addDays(today, etat.intervalle);
    etat.box = paletVisuelDepuisIntervalle(etat.intervalle);
    etat.diplome = diplome; // utile pour l'affichage éventuel
}

function paletVisuelDepuisIntervalle(intervalle) {
    if (intervalle <= 1) return 1;
    if (intervalle <= 3) return 2;
    if (intervalle <= 7) return 3;
    if (intervalle <= 16) return 4;
    return 5;
}

function majEchecsConsecutifs(etat, bon) {
    etat.echecsConsecutifs = bon ? 0 : (etat.echecsConsecutifs || 0) + 1;
    etat.difficile = etat.echecsConsecutifs >= 3;
}

/* ── Indice proposé quand une zone ou une carte résiste ──
   Plutôt que de demander un indice à la création (on ne sait pas encore ce
   qui posera problème), l'app le propose après 2 difficultés de suite
   (✗ ou 〜, "Aucune idée" ou "Incomplète"), seulement s'il n'y a pas déjà
   d'indice. "Plus tard" : on ne redemande pas pendant cette session. */
const SEUIL_DIFFICULTES_INDICE = 2;
const indicesReportesSession = new Set();

function majDifficultesConsecutives(etat, reussi) {
    etat.difficultesConsecutives = reussi ? 0 : (etat.difficultesConsecutives || 0) + 1;
}

function doitProposerIndice(etat, aDejaUnIndice, cleSession) {
    return !aDejaUnIndice
        && (etat.difficultesConsecutives || 0) >= SEUIL_DIFFICULTES_INDICE
        && !indicesReportesSession.has(cleSession);
}
const canvasEl = document.getElementById('zoneCanvas');

/* ---------------- Stockage (IndexedDB, avec repli et migration depuis localStorage) ---------------- */

const DB_NOM = 'memo_revisions_db';
const DB_VERSION = 1;
const MAGASIN = 'donnees';
const CLE_SUPPORTS = 'supports';
const ANCIENNE_CLE_LOCALSTORAGE = 'memo_supports_v2';

function ouvrirDB() {
    return new Promise((resolve, reject) => {
        if (!('indexedDB' in window)) { reject(new Error('IndexedDB indisponible')); return; }
        const req = indexedDB.open(DB_NOM, DB_VERSION);
        req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(MAGASIN)) {
                req.result.createObjectStore(MAGASIN);
            }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

async function chargerSupports() {
    try {
        const db = await ouvrirDB();
        const donnees = await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readonly');
            const req = tx.objectStore(MAGASIN).get(CLE_SUPPORTS);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        if (donnees) return donnees;
        // Rien en IndexedDB : on tente une migration depuis l'ancien localStorage
        const migres = migrerDepuisLocalStorage();
        if (migres.length > 0) {
            supports = migres;
            await sauvegarderSupports();
        }
        return migres;
    } catch (e) {
        // IndexedDB indisponible sur cet appareil : repli sur localStorage (capacité réduite)
        return migrerDepuisLocalStorage();
    }
}

function migrerDepuisLocalStorage() {
    try {
        const raw = localStorage.getItem(ANCIENNE_CLE_LOCALSTORAGE);
        return raw ? JSON.parse(raw) : [];
    } catch (e) {
        return [];
    }
}

async function sauvegarderSupports() {
    if (window.compte) window.compte.apresSauvegarde();
    try {
        const db = await ouvrirDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readwrite');
            tx.objectStore(MAGASIN).put(supports, CLE_SUPPORTS);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
    } catch (e) {
        // Repli sur localStorage si IndexedDB échoue (capacité plus faible)
        try {
            localStorage.setItem(ANCIENNE_CLE_LOCALSTORAGE, JSON.stringify(supports));
        } catch (e2) {
            alert("Espace de stockage insuffisant ou indisponible sur cet appareil. Essaie de supprimer une ancienne fiche, ou exporte tes données en sauvegarde avant qu'il ne soit trop tard.");
        }
    }
}

// Version "différée" pour les champs texte : évite d'écrire tout le tableau
// `supports` (toutes les fiches, toutes matières confondues) en base à
// chaque frappe au clavier. Avec une bibliothèque de fiches qui grossit
// (une centaine de fiches, images incluses), sauvegarder à chaque lettre
// tapée peut créer une sensation de saccade. On regroupe donc les frappes
// rapprochées et on n'écrit qu'une fois la pause dépassée.
let _timerSauvegardeDifferee = null;
let sauvegardeDiffereeEnAttente = false;
function sauvegarderSupportsDifferee(delaiMs = 400) {
    clearTimeout(_timerSauvegardeDifferee);
    sauvegardeDiffereeEnAttente = true;
    _timerSauvegardeDifferee = setTimeout(() => { sauvegardeDiffereeEnAttente = false; sauvegarderSupports(); }, delaiMs);
}

function genererId() {
    return 'sup_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* ---------------- Suivi de série (streak) ---------------- */

/* ---------------- Mode adapté (DYS) ---------------- */

const CLE_DYS = 'preferencesDys';
const DYS_DEFAUT = { actif: false, police: 'systeme', taille: 100, lettres: 0, lignes: 15 };
let preferencesDys = Object.assign({}, DYS_DEFAUT);

async function chargerPreferencesDys() {
    try {
        const db = await ouvrirDB();
        const donnees = await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readonly');
            const req = tx.objectStore(MAGASIN).get(CLE_DYS);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return donnees ? Object.assign({}, DYS_DEFAUT, donnees) : Object.assign({}, DYS_DEFAUT);
    } catch (e) {
        try {
            const raw = localStorage.getItem('memo_dys_v1');
            return raw ? Object.assign({}, DYS_DEFAUT, JSON.parse(raw)) : Object.assign({}, DYS_DEFAUT);
        } catch (e2) {
            return Object.assign({}, DYS_DEFAUT);
        }
    }
}

async function sauvegarderPreferencesDys() {
    try {
        const db = await ouvrirDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readwrite');
            tx.objectStore(MAGASIN).put(preferencesDys, CLE_DYS);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
    } catch (e) {
        try { localStorage.setItem('memo_dys_v1', JSON.stringify(preferencesDys)); } catch (e2) { /* tant pis */ }
    }
}

function appliquerPreferencesDys() {
    document.body.classList.toggle('mode-dys', !!preferencesDys.actif);
    // Police appliquée sur tout le body
    const policeMap = {
        'dyslexique': "'OpenDyslexic', sans-serif",
        'arial': "Arial, 'Helvetica Neue', sans-serif",
        'systeme': "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    };
    const police = policeMap[preferencesDys.police] || policeMap['systeme'];
    document.body.style.fontFamily = police;
    document.documentElement.style.setProperty('--police-dys', police);
    document.documentElement.style.setProperty('--taille-dys', (preferencesDys.taille / 100) + 'em');
    document.documentElement.style.setProperty('--espacement-lettres-dys', (preferencesDys.lettres / 100) + 'em');
    document.documentElement.style.setProperty('--espacement-lignes-dys', (preferencesDys.lignes / 10));
}

function ouvrirModalDys() {
    document.getElementById('champDysActif').checked = !!preferencesDys.actif;
    document.getElementById('champDysPolice').value = preferencesDys.police;
    document.getElementById('champDysTaille').value = preferencesDys.taille;
    document.getElementById('champDysLettres').value = preferencesDys.lettres;
    document.getElementById('champDysLignes').value = preferencesDys.lignes;
    majAffichageReglagesDys();
    document.getElementById('modalDys').classList.add('ouverte');
}

function fermerModalDys() {
    document.getElementById('modalDys').classList.remove('ouverte');
}

/* ================================================================
   TUTORIEL INTERACTIF
   ================================================================ */

const TUTORIEL_ONGLETS = [
    { cle: 'demarrer', icone: '🚀', label: 'Démarrer' },
    { cle: 'flashcards', icone: '🗒️', label: 'Flashcards' },
    { cle: 'masque', icone: '🖼️', label: 'Cours masqué' },
    { cle: 'agenda', icone: '📅', label: 'Agenda' },
    { cle: 'sauvegarder', icone: '💾', label: 'Sauvegarder' },
];

const TUTORIEL_CONTENU = {
    demarrer: [
        { section: null, etapes: [
            'Tape sur <strong>+</strong> → choisis ce que tu veux créer ou importer',
            'Importer un fichier de ton prof → tape sur "Importer des flashcards" ou "Importer un cours masqué"',
            'Après import → la fiche apparaît dans "Mes fiches"',
            'Tape "Réviser" dans le menu ⋯ pour commencer',
        ] },
    ],
    flashcards: [
        { section: 'Réviser', etapes: [
            "La question s'affiche — essaie de te souvenir de la réponse",
            'Tape "Voir la réponse" pour révéler',
            'Évalue honnêtement avec les 4 boutons colorés :<br>'
                + '🔴 Aucune idée → revient dès le lendemain<br>'
                + '🟠 Incomplète ou inexacte → revient dès le lendemain aussi<br>'
                + '🔵 Correcte après réflexion → revient dans 2 jours<br>'
                + '🟢 Réponse immédiate → revient dans 3 jours',
            "Tant qu'une carte est nouvelle, elle revient vite (1 à 3 jours) pour bien s'ancrer. Une fois apprise sur plusieurs jours différents, les intervalles s'allongent progressivement (jusqu'à plusieurs semaines).",
            "L'app calcule tout ça automatiquement pour chaque carte, et t'indique sous chaque bouton quand elle reviendra",
        ] },
    ],
    masque: [
        { section: 'Créer', etapes: [
            'Crée une nouvelle fiche → choisis "Cours masqué"',
            'Tape 📷 Photo pour prendre une photo de ton cours ou en importer une depuis tes photos, ou 📄 PDF pour importer un PDF',
            'Appuie et glisse sur l\'image pour créer une zone à mémoriser',
            'Le bouton de couleur choisit la couleur des cadres (ou celle de la zone sélectionnée)',
            'Si tu veux, touche le numéro d\'une zone pour lui ajouter un indice. Sinon, l\'app te proposera d\'en écrire un si la zone te pose problème',
            'Tape "🧠 Réviser maintenant" quand tu as fini',
        ] },
        { section: 'Réviser', etapes: [
            'Les zones sont masquées — tape sur une zone pour la révéler',
            'Évalue avec ✓ / 〜 / ✗',
            'La couleur de la bordure indique ton niveau :<br>'
                + '🟢 Vert → tu savais<br>'
                + '🟠 Orange → approximatif<br>'
                + '🔴 Rouge → à retravailler',
            'Tape "🔄 Recommencer" pour remasquer toutes les zones',
        ] },
    ],
    agenda: [
        { section: null, etapes: [
            "Lors de la création d'une fiche, tu peux indiquer une date d'évaluation",
            "L'app planifie automatiquement des révisions à J-7, J-3 et J-1",
            "L'onglet Agenda affiche ton planning de révision",
            "Une alerte apparaît sur l'accueil si un contrôle est dans moins de 7 jours",
        ] },
    ],
    sauvegarder: [
        { section: null, etapes: [
            'Vas dans "Mes fiches" → bouton "☁️ Sauvegarder dans mon cloud" en bas',
            'Dans la fenêtre qui s\'ouvre : "Enregistrer dans Fichiers" → "iCloud Drive" (ou ton cloud) → "Enregistrer"',
            'Le fichier porte toujours le même nom : choisis "Remplacer" pour mettre à jour ta sauvegarde',
            "Si tu changes d'iPad ou vides le cache → \"☁️ Restaurer depuis mon cloud\" pour tout récupérer",
            "L'app te rappelle de sauvegarder si tu ne l'as pas fait depuis 7 jours",
        ], avertissement: '⚠️ Sans sauvegarde, tu risques de perdre tes fiches si Safari vide son cache.' },
    ],
};

let tutorielOngletActuel = 'demarrer';

function ouvrirTutoriel() {
    afficherVue('tutoriel');
    const barre = document.getElementById('tutoOnglets');
    barre.innerHTML = TUTORIEL_ONGLETS.map(o =>
        `<button type="button" class="tuto-onglet" data-onglet="${o.cle}" onclick="afficherOngletTutoriel('${o.cle}')">${o.icone} ${o.label}</button>`
    ).join('');
    afficherOngletTutoriel('demarrer');
}

function fermerTutoriel() {
    goTab('reglages');
}

function afficherOngletTutoriel(cle) {
    tutorielOngletActuel = cle;
    document.querySelectorAll('#tutoOnglets .tuto-onglet').forEach(btn => {
        btn.classList.toggle('actif', btn.dataset.onglet === cle);
    });
    const blocs = TUTORIEL_CONTENU[cle] || [];
    document.getElementById('tutoContenu').innerHTML = blocs.map(bloc => {
        const titreHtml = bloc.section ? `<div class="tuto-section-titre">${bloc.section}</div>` : '';
        const etapesHtml = bloc.etapes.map((texte, i) =>
            `<div class="tuto-etape"><div class="tuto-etape-n">${i + 1}</div><div class="tuto-etape-texte">${texte}</div></div>`
        ).join('');
        const avertHtml = bloc.avertissement ? `<div class="tuto-avertissement">${bloc.avertissement}</div>` : '';
        return titreHtml + etapesHtml + avertHtml;
    }).join('');
}

function majAffichageReglagesDys() {
    document.getElementById('valeurDysTaille').textContent = preferencesDys.taille + '%';
    document.getElementById('valeurDysLettres').textContent = (preferencesDys.lettres / 100).toFixed(2) + 'em';
    document.getElementById('valeurDysLignes').textContent = (preferencesDys.lignes / 10).toFixed(1);
    const policeMap = {
        'dyslexique': "'OpenDyslexic', sans-serif",
        'arial': "Arial, 'Helvetica Neue', sans-serif",
        'systeme': "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    };
    const apercu = document.getElementById('apercuDys');
    apercu.style.fontFamily = policeMap[preferencesDys.police] || policeMap['systeme'];
    apercu.style.fontSize = (preferencesDys.taille / 100) + 'em';
    apercu.style.letterSpacing = (preferencesDys.lettres / 100) + 'em';
    apercu.style.lineHeight = (preferencesDys.lignes / 10);
}

function changerDys(champ, valeur) {
    if (champ === 'actif') preferencesDys.actif = valeur;
    else if (champ === 'police') preferencesDys.police = valeur;
    else if (champ === 'taille') preferencesDys.taille = parseInt(valeur, 10);
    else if (champ === 'lettres') preferencesDys.lettres = parseInt(valeur, 10);
    else if (champ === 'lignes') preferencesDys.lignes = parseInt(valeur, 10);
    majAffichageReglagesDys();
    appliquerPreferencesDys();
    sauvegarderPreferencesDys();
}

const CLE_STREAK = 'streak';

async function chargerStreak() {
    try {
        const db = await ouvrirDB();
        const donnees = await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readonly');
            const req = tx.objectStore(MAGASIN).get(CLE_STREAK);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return donnees || { jours: 0, derniereVisite: null };
    } catch (e) {
        try {
            const raw = localStorage.getItem('memo_streak_v1');
            return raw ? JSON.parse(raw) : { jours: 0, derniereVisite: null };
        } catch (e2) {
            return { jours: 0, derniereVisite: null };
        }
    }
}

async function sauvegarderStreak(streak) {
    try {
        const db = await ouvrirDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readwrite');
            tx.objectStore(MAGASIN).put(streak, CLE_STREAK);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
    } catch (e) {
        try { localStorage.setItem('memo_streak_v1', JSON.stringify(streak)); } catch (e2) { /* tant pis pour le streak */ }
    }
}

let streakActuel = { jours: 0, derniereVisite: null };

async function mettreAJourStreak() {
    streakActuel = await chargerStreak();
    const aujourdhui = todayStr();
    if (streakActuel.derniereVisite === aujourdhui) {
        // déjà compté aujourd'hui, rien à changer
    } else if (streakActuel.derniereVisite === addDays(aujourdhui, -1)) {
        streakActuel.jours += 1;
        streakActuel.derniereVisite = aujourdhui;
        await sauvegarderStreak(streakActuel);
    } else {
        streakActuel.jours = 1;
        streakActuel.derniereVisite = aujourdhui;
        await sauvegarderStreak(streakActuel);
    }
}

/* ---------------- Rappel calendrier (.ics) — plusieurs rappels possibles ---------------- */

let rappelsEnAttente = [];
const NOMS_JOURS = { MO: 'Lun', TU: 'Mar', WE: 'Mer', TH: 'Jeu', FR: 'Ven', SA: 'Sam', SU: 'Dim' };

function ouvrirMenuContextuel() { document.getElementById('modalContextuel').classList.add('ouverte'); }
function fermerMenuContextuel() { document.getElementById('modalContextuel').classList.remove('ouverte'); }
// Aliases pour compatibilité
function ouvrirMenuPlus() { ouvrirMenuContextuel(); }
function fermerMenuPlus() { fermerMenuContextuel(); }
function ouvrirMenuExercices() { ouvrirMenuContextuel(); }
function fermerMenuExercices() { fermerMenuContextuel(); }

function ouvrirModalRappel() {
    if (!supportActif) return;
    rappelsEnAttente = [];
    afficherListeRappelsEnAttente();
    document.getElementById('titreModalRappel').textContent = '📅 Rappels — ' + supportActif.nom;
    document.getElementById('champFrequenceRappel').value = 'jour';
    majAffichageChampsRappel();
    document.getElementById('modalRappel').classList.add('ouverte');
}

function fermerModalRappel() {
    document.getElementById('modalRappel').classList.remove('ouverte');
}

function majAffichageChampsRappel() {
    const f = document.getElementById('champFrequenceRappel').value;
    document.getElementById('joursSemaineRappel').style.display = f === 'semaine' ? '' : 'none';
    document.getElementById('dateUniqueRappelWrap').style.display = f === 'unique' ? '' : 'none';
}

function formaterDateICS(d) {
    return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

function ajouterRappelListe() {
    const heureVal = document.getElementById('champHeureRappel').value || '18:00';
    const frequence = document.getElementById('champFrequenceRappel').value;
    const entree = { heure: heureVal, frequence: frequence };

    if (frequence === 'semaine') {
        const jours = Array.from(document.querySelectorAll('#joursSemaineRappel input:checked')).map(c => c.value);
        if (jours.length === 0) { alert('Coche au moins un jour de la semaine.'); return; }
        entree.jours = jours;
    } else if (frequence === 'unique') {
        const date = document.getElementById('champDateRappel').value;
        if (!date) { alert('Choisis une date.'); return; }
        entree.date = date;
    }

    rappelsEnAttente.push(entree);
    afficherListeRappelsEnAttente();
}

function supprimerRappelListe(i) {
    rappelsEnAttente.splice(i, 1);
    afficherListeRappelsEnAttente();
}

function resumeRappel(entree) {
    if (entree.frequence === 'jour') return 'Tous les jours à ' + entree.heure;
    if (entree.frequence === 'semaine') return entree.jours.map(j => NOMS_JOURS[j]).join(', ') + ' à ' + entree.heure;
    return 'Le ' + entree.date.split('-').reverse().join('/') + ' à ' + entree.heure;
}

function afficherListeRappelsEnAttente() {
    const conteneur = document.getElementById('listeRappelsEnAttente');
    if (rappelsEnAttente.length === 0) { conteneur.innerHTML = ''; return; }
    conteneur.innerHTML = rappelsEnAttente.map((r, i) => `
        <div class="ligne-rappel-attente">
            <span>⏰ ${resumeRappel(r)}</span>
            <button onclick="supprimerRappelListe(${i})">✕</button>
        </div>
    `).join('');
}

function prochaineOccurrenceJour(heure, minute, joursCodes) {
    const codesParJourSemaine = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
    const maintenant = new Date();
    for (let i = 0; i < 8; i++) {
        const d = new Date();
        d.setDate(d.getDate() + i);
        d.setHours(heure, minute, 0, 0);
        if (joursCodes.includes(codesParJourSemaine[d.getDay()]) && d > maintenant) return d;
    }
    const repli = new Date();
    repli.setDate(repli.getDate() + 7);
    repli.setHours(heure, minute, 0, 0);
    return repli;
}

function construireVEVENT(entree, nomSupport, supportId, index) {
    const [heure, minute] = entree.heure.split(':').map(Number);
    let debut, rrule = '';

    if (entree.frequence === 'jour') {
        debut = new Date();
        debut.setHours(heure, minute, 0, 0);
        if (debut < new Date()) debut.setDate(debut.getDate() + 1);
        rrule = 'RRULE:FREQ=DAILY';
    } else if (entree.frequence === 'semaine') {
        debut = prochaineOccurrenceJour(heure, minute, entree.jours);
        rrule = 'RRULE:FREQ=WEEKLY;BYDAY=' + entree.jours.join(',');
    } else {
        const [an, mois, jour] = entree.date.split('-').map(Number);
        debut = new Date(an, mois - 1, jour, heure, minute, 0, 0);
    }
    const fin = new Date(debut.getTime() + 15 * 60000);
    const uid = 'memo-revisions-' + supportId + '-' + index + '-' + Date.now() + '@joachimbellamy-alt.github.io';

    const lignes = [
        'BEGIN:VEVENT',
        'UID:' + uid,
        'DTSTAMP:' + formaterDateICS(new Date()),
        'DTSTART:' + formaterDateICS(debut),
        'DTEND:' + formaterDateICS(fin)
    ];
    if (rrule) lignes.push(rrule);
    lignes.push(
        'SUMMARY:🧠 Réviser : ' + nomSupport,
        'DESCRIPTION:Ouvre l\'app Mes révisions et reprends la fiche « ' + nomSupport + ' ».',
        'END:VEVENT'
    );
    return lignes;
}

function telechargerRappels() {
    if (!supportActif) return;
    if (rappelsEnAttente.length === 0) { alert("Ajoute au moins un rappel à la liste avant de télécharger."); return; }

    let lignes = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Mes Revisions//FR'];
    rappelsEnAttente.forEach((entree, i) => {
        lignes = lignes.concat(construireVEVENT(entree, supportActif.nom, supportActif.id, i));
    });
    lignes.push('END:VCALENDAR');
    const ics = lignes.join('\r\n');

    const blob = new Blob([ics], { type: 'text/calendar' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rappels-' + supportActif.nom.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) + '.ics';
    a.click();
    fermerModalRappel();
}

/* ---------------- Sauvegarde / restauration manuelle (fichier .json) ---------------- */

// Sur iOS/iPadOS, TOUT téléchargement de fichier texte (quel que soit son
// type MIME ou son extension) déclenche l'écran de téléchargement natif de
// Safari, qui affiche un aperçu du contenu — pour un JSON, ça ressemble à
// des "hiéroglyphes" intimidants. C'est un comportement du système, pas du
// navigateur ni de notre code : aucun réglage de Blob ne peut l'empêcher.
// La feuille de partage native (AirDrop, Mail, Enregistrer dans Fichiers...)
// n'a pas ce défaut : elle affiche juste une icône de fichier générique.
// On l'utilise donc en priorité sur iOS/iPadOS, avec repli automatique sur
// le téléchargement classique si le partage échoue ou n'est pas disponible.
// Sur Mac, on garde le téléchargement classique : c'est là, historiquement,
// que la feuille de partage posait problème (pas de bouton "Enregistrer").
// Renvoie true si le fichier a bien été partagé/téléchargé, false si l'élève
// a fermé la feuille de partage sans rien choisir (annulation délibérée —
// à ne pas confondre avec un échec, cf. appelants qui n'agissent qu'en cas
// de succès, ex. mémoriser la date de sauvegarde).
async function exporterFichierApp(blob, nomFichier) {
    const estIOS = /iP(hone|ad|od)/.test(navigator.userAgent);
    if (estIOS && navigator.share && navigator.canShare) {
        try {
            const fichier = new File([blob], nomFichier, { type: blob.type });
            if (navigator.canShare({ files: [fichier] })) {
                await navigator.share({ files: [fichier] });
                return true;
            }
        } catch (err) {
            // AbortError = l'élève a fermé la feuille de partage sans choisir :
            // c'est un choix délibéré, pas une erreur.
            if (err && err.name === 'AbortError') return false;
            // Autre erreur (type de fichier refusé, API indisponible...) :
            // on continue vers le téléchargement classique ci-dessous.
        }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = nomFichier;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return true;
}

function exporterDonnees() {
    if (supports.length === 0) { alert("Tu n'as encore aucune fiche à exporter."); return; }
    const paquet = { type: 'sauvegarde-memo-revisions', version: 1, exporteLe: new Date().toISOString(), supports: supports };
    const blob = new Blob([JSON.stringify(paquet, null, 2)], { type: 'application/octet-stream' });
    // Toujours le même nom : dans son cloud, l'élève remplace l'ancienne
    // sauvegarde au lieu d'en accumuler une par date.
    exporterFichierApp(blob, NOM_FICHIER_SAUVEGARDE).then((reussi) => {
        if (!reussi) return; // annulé par l'élève : ne pas marquer la sauvegarde comme faite
        localStorage.setItem('memo_derniere_sauvegarde', Date.now().toString());
        cacherBannieresSauvegarde();
        majDerniereSauvegardeUI();
    });
}

/* ── Sauvegarde dans le cloud de l'élève (iCloud Drive, OneDrive, Drive…) ──
   Une app web ne peut pas écrire seule dans le cloud : on ouvre la feuille de
   partage, et un mini-guide montre, la première fois, les 3 touchers à faire. */
const NOM_FICHIER_SAUVEGARDE = 'memo-revisions-sauvegarde.json';
const CLE_GUIDE_CLOUD = 'memo_guide_cloud_vu';

function estAppareilIOS() {
    return /iP(hone|ad|od)/.test(navigator.userAgent)
        || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); // iPad en mode "ordinateur"
}

function sauvegarderDansCloud() {
    if (supports.length === 0) { alert("Tu n'as encore aucune fiche à sauvegarder."); return; }
    let dejaVu = false;
    try { dejaVu = !!localStorage.getItem(CLE_GUIDE_CLOUD); } catch (e) { /* tant pis */ }
    if (dejaVu) { exporterDonnees(); return; }
    ouvrirGuideCloud(true);
}

function ouvrirGuideCloud(puisSauvegarder) {
    const ios = estAppareilIOS();
    const etapes = ios ? [
        'Dans la fenêtre qui s\'ouvre, choisis <strong>« Enregistrer dans Fichiers »</strong>.',
        'Choisis <strong>« iCloud Drive »</strong> (ou ton cloud : OneDrive, Google Drive…).',
        'Touche <strong>« Enregistrer »</strong>. Si on te le demande, choisis <strong>« Remplacer »</strong> : ta sauvegarde sera mise à jour.'
    ] : [
        'Le fichier <strong>' + NOM_FICHIER_SAUVEGARDE + '</strong> va dans tes Téléchargements.',
        'Range-le dans ton dossier <strong>iCloud Drive</strong> (ou OneDrive, Google Drive…).',
        'La prochaine fois, remplace l\'ancien fichier par le nouveau.'
    ];
    document.getElementById('guideCloudEtapes').innerHTML = etapes.map((t, i) =>
        '<div class="guide-cloud-etape"><span class="guide-cloud-num">' + (i + 1) + '</span><span>' + t + '</span></div>'
    ).join('');
    const btn = document.getElementById('guideCloudBtn');
    btn.textContent = puisSauvegarder ? 'J\'ai compris, on y va →' : 'J\'ai compris';
    btn.onclick = () => {
        try { localStorage.setItem(CLE_GUIDE_CLOUD, '1'); } catch (e) { /* tant pis */ }
        document.getElementById('feuilleGuideCloud').style.display = 'none';
        if (puisSauvegarder) exporterDonnees();
    };
    document.getElementById('feuilleGuideCloud').style.display = 'flex';
}

function fermerGuideCloudSiExterieur(ev) {
    if (ev.target.id === 'feuilleGuideCloud') document.getElementById('feuilleGuideCloud').style.display = 'none';
}

function restaurerDepuisCloud() {
    document.getElementById('inputImportTotal').click();
}

// "Dernière sauvegarde : il y a X jours", sous les boutons de Mes fiches.
function majDerniereSauvegardeUI() {
    const el = document.getElementById('infoDerniereSauvegarde');
    if (!el) return;
    let t = 0;
    try { t = parseInt(localStorage.getItem('memo_derniere_sauvegarde') || '0'); } catch (e) { /* tant pis */ }
    if (!t) { el.textContent = '⚠️ Aucune sauvegarde pour l\'instant'; el.style.color = '#C93400'; return; }
    const jours = Math.floor((Date.now() - t) / 86400000);
    el.textContent = 'Dernière sauvegarde : ' + (jours === 0 ? 'aujourd\'hui' : jours === 1 ? 'hier' : 'il y a ' + jours + ' jours');
    el.style.color = jours >= 7 ? '#C93400' : '';
}

function exporterSupportId(id) {
    const s = supports.find(x => x.id === id);
    if (!s) return;
    const ancienSupport = supportActif;
    supportActif = s;
    partagerSupport().then(() => { supportActif = ancienSupport; });
}

async function partagerSupport() {
    if (!supportActif) return;
    const paquet = { type: 'sauvegarde-memo-revisions', version: 1, exporteLe: new Date().toISOString(), supports: [supportActif] };
    const texte = JSON.stringify(paquet, null, 2);
    const nomFichier = 'support-' + supportActif.nom.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) + '.json';
    const blob = new Blob([texte], { type: 'application/octet-stream' });
    await exporterFichierApp(blob, nomFichier);
}

document.getElementById('inputImport').onchange = (e) => {
    traiterFichiersImport(e.target.files);
    e.target.value = '';
};

function lireFichierTexte(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        // Filet de sécurité : sur iOS, la lecture d'un fichier reçu par
        // AirDrop/iCloud peut parfois rester bloquée sans jamais déclencher
        // ni onload ni onerror. Sans ce délai, l'import restait alors
        // silencieusement figé, sans aucun message pour l'élève.
        const delaiSecurite = setTimeout(() => reject(new Error('La lecture du fichier a expiré (délai dépassé).')), 15000);
        reader.onload = (ev) => { clearTimeout(delaiSecurite); resolve(ev.target.result); };
        reader.onerror = () => { clearTimeout(delaiSecurite); reject(reader.error); };
        reader.readAsText(file);
    });
}

// Importe un ou plusieurs fichiers JSON sélectionnés d'un coup (multi-sélection).
// Chaque fichier est traité indépendamment ; les fiches déjà présentes (même id)
// sont ignorées pour éviter les doublons si le même paquet est réimporté.
// Petit filet de sécurité : sans lui, une erreur inattendue au milieu de
// l'import (fichier corrompu, structure imprévue...) plantait la fonction
// en silence — aucune alerte, aucun toast, rien de visible pour l'élève.
async function traiterFichiersImport(fileList) {
    try {
        await traiterFichiersImportInterne(fileList);
    } catch (err) {
        console.error('Erreur import :', err);
        alert("Une erreur inattendue a empêché l'import.\n\n" + (err && err.message ? err.message : err) + "\n\nEssaie de réexporter le fichier, ou vérifie qu'il n'est pas corrompu/incomplet.");
    }
}

async function traiterFichiersImportInterne(fileList) {
    const fichiers = Array.from(fileList || []);
    if (!fichiers.length) return;

    let paquetsImportes = 0;
    let fichesAjoutees = 0;
    let enErreur = 0;
    let toutesDejaPresentes = true; // reste vrai seulement si au moins un fichier était lisible ET reconnu

    for (const file of fichiers) {
        let paquet;
        try {
            const texte = await lireFichierTexte(file);
            paquet = JSON.parse(texte);
        } catch (err) {
            enErreur++;
            toutesDejaPresentes = false;
            continue;
        }

        let importes = [];

        // Format 1 : tableau direct de supports
        if (Array.isArray(paquet)) {
            if (paquet.length > 0 && paquet[0].cartes !== undefined) {
                importes = paquet; // tableau de supports complets
            } else if (paquet.length > 0 && (paquet[0].question !== undefined || paquet[0].recto !== undefined)) {
                // Tableau de cartes brutes → un seul support
                importes = [creerSupportDepuisCartesBrutes(paquet, file.name.replace('.json', ''))];
            }
        }
        // Format 2 : objet avec clé "supports"
        else if (paquet.supports && Array.isArray(paquet.supports)) {
            importes = paquet.supports;
        }
        // Format 3 : objet avec clé "cartes" (format IA courant)
        else if (paquet.cartes && Array.isArray(paquet.cartes)) {
            importes = [creerSupportDepuisCartesBrutes(paquet.cartes, paquet.nom || paquet.titre || file.name.replace('.json', ''))];
        }
        // Format 4 : objet avec clé "flashcards"
        else if (paquet.flashcards && Array.isArray(paquet.flashcards)) {
            importes = [creerSupportDepuisCartesBrutes(paquet.flashcards, paquet.nom || paquet.titre || file.name.replace('.json', ''))];
        }
        // Format 5 : support unique (objet avec cartes)
        else if (paquet.nom && paquet.type) {
            importes = [paquet];
        }

        if (!importes.length) {
            enErreur++;
            toutesDejaPresentes = false;
            continue;
        }

        // Le fichier est valide et reconnu : s'il finit par ne rien ajouter,
        // c'est forcément parce que toutes ses fiches sont des doublons —
        // pas un problème de format. On distingue ce cas juste en dessous
        // pour ne pas afficher à tort "Format non reconnu".
        let ajouteesPourCeFichier = 0;
        let doublonsPourCeFichier = 0;
        importes.forEach((s) => {
            // Dédupliquer par id : une fiche déjà présente dans la bibliothèque
            // (même id d'origine, ex. paquet réimporté par erreur) n'est pas rajoutée.
            if (s.id && supports.some(x => x.id === s.id)) { doublonsPourCeFichier++; return; }
            supports.push(Object.assign({}, s, { id: s.id || genererId() }));
            ajouteesPourCeFichier++;
        });

        if (ajouteesPourCeFichier > 0) {
            paquetsImportes++;
            fichesAjoutees += ajouteesPourCeFichier;
            toutesDejaPresentes = false;
        } else if (doublonsPourCeFichier === 0) {
            toutesDejaPresentes = false;
        }
    }

    if (fichesAjoutees > 0) {
        migrerVersPagesEtType(supports);
        await sauvegarderSupports();
        afficherAccueil();
    }

    if (paquetsImportes === 0) {
        if (toutesDejaPresentes) {
            alert('✅ Cette fiche est déjà dans ta bibliothèque — rien à importer.\n\nSi tu voulais récupérer une version plus ancienne, supprime d\'abord la fiche actuelle dans "Mes fiches" avant de réimporter.');
        } else if (fichiers.length === 1) {
            alert('Format non reconnu ou fichier invalide.\n\nL\'app accepte ces formats :\n\n• {"supports": [{...}]}\n• {"cartes": [{"recto":"...", "verso":"..."}]}\n• [{"question":"...", "reponse":"..."}]\n\nDemande à l\'IA de générer les cartes au format :\n{"cartes": [{"recto": "Question", "verso": "Réponse"}]}');
        } else {
            alert("Aucune fiche n'a pu être importée (fichiers invalides, ou déjà toutes présentes dans ta bibliothèque).");
        }
        return;
    }

    let msg = '✅ ' + paquetsImportes + ' paquet' + (paquetsImportes > 1 ? 's' : '') + ' importé' + (paquetsImportes > 1 ? 's' : '')
        + ' — ' + fichesAjoutees + ' fiche' + (fichesAjoutees > 1 ? 's' : '') + ' ajoutée' + (fichesAjoutees > 1 ? 's' : '');
    if (enErreur > 0) msg += ' (' + enErreur + ' ignoré' + (enErreur > 1 ? 's' : '') + ')';
    afficherToastMsg(msg, 3500);
}

// Fiches d'exemple prêtes à l'emploi (flashcards Révolution française +
// cours masqué carte des espaces de faible densité). Chargées à la demande
// depuis ./exemples/ plutôt qu'embarquées dans app.js, pour ne pas alourdir
// le chargement de l'app pour les élèves qui n'en ont pas besoin.
const FICHES_EXEMPLES = [
    { fichier: './exemples/flashcards-revolution-francaise.json', id: 'revolution-francaise-001' },
    { fichier: './exemples/carte-espaces-faible-densite.json', id: 'sup_mrcgjfcc4s6jej' }
];

async function chargerFichesExemples() {
    const dejaToutes = FICHES_EXEMPLES.every(ex => supports.some(s => s.id === ex.id));
    if (dejaToutes) {
        afficherToastMsg('✅ Les fiches d\'exemple sont déjà dans ta bibliothèque.', 3000);
        return;
    }

    let ajoutees = 0;
    for (const ex of FICHES_EXEMPLES) {
        if (supports.some(s => s.id === ex.id)) continue; // déjà présente
        try {
            const reponse = await fetch(ex.fichier);
            if (!reponse.ok) throw new Error('HTTP ' + reponse.status);
            const paquet = await reponse.json();
            const importes = (paquet.supports && Array.isArray(paquet.supports)) ? paquet.supports : [];
            importes.forEach((s) => {
                if (s.id && supports.some(x => x.id === s.id)) return;
                supports.push(Object.assign({}, s, { id: s.id || genererId() }));
                ajoutees++;
            });
        } catch (err) {
            console.error('Erreur chargement fiche exemple :', ex.fichier, err);
        }
    }

    if (ajoutees > 0) {
        migrerVersPagesEtType(supports);
        await sauvegarderSupports();
        afficherAccueil();
        afficherToastMsg('✅ ' + ajoutees + ' fiche' + (ajoutees > 1 ? 's' : '') + ' d\'exemple ajoutée' + (ajoutees > 1 ? 's' : '') + ' — regarde dans "Mes fiches".', 3500);
    } else {
        alert("Impossible de charger les fiches d'exemple pour le moment (connexion nécessaire au premier chargement).");
    }
}

function creerSupportDepuisCartesBrutes(cartesBrutes, nom) {
    const cartes = cartesBrutes.map(c => ({
        id: genererId(),
        recto: c.recto || c.question || c.front || c.terme || c.mot || String(Object.values(c)[0] || ''),
        verso: c.verso || c.reponse || c.back || c.definition || c.traduction || String(Object.values(c)[1] || ''),
        audio: ''
    })).filter(c => c.recto && c.verso);
    return {
        id: genererId(),
        nom: nom || 'Fiche importée',
        matiere: 'Autre',
        type: 'texte',
        cartes: cartes,
        etat: {},
        creeLe: Date.now()
    };
}

/* ---------------- Bannière "Ajouter à l'écran d'accueil" ---------------- */

function estStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function afficherBanniereEcranAccueilSiBesoin() {
    if (estStandalone()) return;
    if (sessionStorage.getItem('banniere_masquee')) return;
    const banniere = document.getElementById('banniereAjoutEcran');
    if (banniere) banniere.style.display = 'flex';
}

function fermerBanniereEcranAccueil() {
    document.getElementById('banniereAjoutEcran').style.display = 'none';
    try { sessionStorage.setItem('banniere_masquee', '1'); } catch (e) { /* tant pis */ }
}

/* ---------------- Bannière de mise à jour du service worker ---------------- */
let swMiseAJourEnAttente = null;

// Mise à jour automatique : une nouvelle version est appliquée d'elle-même,
// mais seulement quand l'élève est sur un écran "calme" (accueil, Mes fiches,
// Agenda, Réglages) — jamais en pleine révision ni pendant la création d'une
// fiche. Sinon elle attend le prochain passage sur un de ces écrans.
const VUES_SANS_RISQUE_MAJ = ['accueil', 'supports', 'agenda', 'reglages', 'tutoriel'];
let miseAJourEnCours = false;

function afficherBanniereMiseAJour(worker) {
    swMiseAJourEnAttente = worker;
    appliquerMiseAJourSiPossible();
}

function appliquerMiseAJourSiPossible() {
    if (!swMiseAJourEnAttente || miseAJourEnCours) return;
    if (!VUES_SANS_RISQUE_MAJ.includes(vueActuelle)) return;
    if (document.visibilityState === 'hidden') return;
    appliquerMiseAJourDisponible();
}

document.addEventListener('visibilitychange', appliquerMiseAJourSiPossible);

async function appliquerMiseAJourDisponible() {
    miseAJourEnCours = true;
    const banniere = document.getElementById('banniereMiseAJour');
    if (banniere) banniere.style.display = 'none';
    // Une sauvegarde différée en attente est écrite avant de recharger.
    if (sauvegardeDiffereeEnAttente) {
        clearTimeout(_timerSauvegardeDifferee);
        try { await sauvegarderSupports(); } catch (e) { /* on recharge quand même */ }
    }
    try { sessionStorage.setItem('maj_appliquee', '1'); } catch (e) { /* tant pis */ }
    if (swMiseAJourEnAttente) swMiseAJourEnAttente.postMessage('skipWaiting');
    // Filet de sécurité : si l'activation du nouveau SW ne déclenche pas
    // "controllerchange" (cas rare), on recharge quand même après un court délai.
    setTimeout(() => window.location.reload(), 1200);
}

/* ---------------- Navigation entre vues ---------------- */

let ongletActif = 'reviser'; // 'reviser' | 'agenda' | 'reglages'

function goTab(tab) {
    ongletActif = tab;
    ['tabReviser','tabSupports','tabAgenda','tabReglages'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('actif');
    });
    if (tab === 'reviser') {
        document.getElementById('tabReviser').classList.add('actif');
        afficherAccueil();
    } else if (tab === 'supports') {
        document.getElementById('tabSupports').classList.add('actif');
        afficherVue('supports');
        afficherBibliotheque();
    } else if (tab === 'agenda') {
        document.getElementById('tabAgenda').classList.add('actif');
        afficherVue('agenda');
        rendreAgenda();
    } else if (tab === 'reglages') {
        document.getElementById('tabReglages').classList.add('actif');
        afficherVue('reglages');
        afficherEspaceStockage();
        verifierDeblocageIA();
    }
}

function afficherVue(nom) {
    // Changer de vue peut faire disparaître le bouton 🎤 qui a démarré une
    // dictée (ex. sortir de l'édition d'une fiche) : on l'arrête pour ne pas
    // laisser le micro actif sans bouton pour l'éteindre.
    arreterDicteeEnCours();
    const TOUTES = ['vueAccueil','vueEdition','vueRevision','vueRecadrage','vueEditionTexte',
        'vueRevisionCarte','vueQCMTexte','vueEcrireTexte','vueAgenda','vueReglages','vueSupports','vueTutoriel'];
    TOUTES.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });
    const cible = document.getElementById('vue' + nom.charAt(0).toUpperCase() + nom.slice(1));
    if (cible) cible.style.display = '';

    // Titre du header selon la vue
    const titres = {
        accueil: 'Mes révisions',
        supports: 'Mes fiches',
        edition: supportActif ? supportActif.nom : '',
        revision: supportActif ? supportActif.nom : '',
        recadrage: 'Recadrage',
        editionTexte: supportActif ? supportActif.nom : '',
        revisionCarte: supportActif ? supportActif.nom : '🔀 Session mélangée',
        qcmTexte: '📝 ' + (supportActif ? supportActif.nom : ''),
        ecrireTexte: '⌨️ ' + (supportActif ? supportActif.nom : ''),
        agenda: 'Mon agenda de révision',
        reglages: 'Réglages',
        tutoriel: "Comment utiliser l'app",
    };
    const titreEl = document.getElementById('titreHeader');
    if (titreEl) titreEl.textContent = titres[nom] || 'Mes révisions';
    vueActuelle = nom;
    if (window.compte) window.compte.changementDeVue();
    if (nom === 'edition') {
        // Hauteur réelle de l'en-tête, pour coller la barre d'outils juste dessous.
        const entete = document.querySelector('header');
        if (entete) document.documentElement.style.setProperty('--hauteur-entete', entete.offsetHeight + 'px');
    }
    if (typeof appliquerMiseAJourSiPossible === 'function') setTimeout(appliquerMiseAJourSiPossible, 0);

    // Le bouton flottant "+" n'a de sens que là où on gère la liste de fiches
    const fab = document.getElementById('fabAjouter');
    if (fab) fab.style.display = (nom === 'accueil' || nom === 'supports') ? 'flex' : 'none';
}

function retourAccueil() {
    sauvegarderSupports();
    supportActif = null;
    afficherAccueil();
}

const ORDRE_MATIERES = [
    'Français', 'Maths', 'Histoire-Géo-EMC', 'Anglais', 'Espagnol', 'EMI',
    'Sciences', 'SVT', 'Sciences physiques', 'Latin', 'Éducation musicale', 'Arts plastiques', 'Autre'
];
const ICONES_MATIERES = {
    'Français': '📖', 'Maths': '📐', 'Histoire-Géo-EMC': '🌍', 'Anglais': '🇬🇧', 'Espagnol': '🇪🇸',
    'EMI': '📰', 'Sciences': '🧪', 'SVT': '🔬', 'Sciences physiques': '⚛️', 'Latin': '🏛️',
    'Éducation musicale': '🎵', 'Arts plastiques': '🎨', 'Autre': '📦'
};
// Dégradé de couleur par matière — tuiles de la bibliothèque
const GRADIENTS_MATIERES = {
    'Français': ['#007AFF', '#0040CC'],
    'Maths': ['#FF9500', '#CC6600'],
    'Histoire-Géo-EMC': ['#34C759', '#1A7A35'],
    'Anglais': ['#FF3B30', '#AA0000'],
    'Espagnol': ['#FFCC00', '#B38600'],
    'EMI': ['#5856D6', '#34328C'],
    'Sciences': ['#00C7BE', '#007A73'],
    'SVT': ['#5AC8FA', '#0077AA'],
    'Sciences physiques': ['#AF52DE', '#6A1A9A'],
    'Latin': ['#A2845E', '#5C4A2E'],
    'Éducation musicale': ['#FF2D55', '#99102F'],
    'Arts plastiques': ['#DA5AA6', '#8C2E68'],
    'Autre': ['#8E8E93', '#48484A'],
};
function gradientMatiere(nom) {
    const g = GRADIENTS_MATIERES[nom] || GRADIENTS_MATIERES['Autre'];
    return `linear-gradient(140deg, ${g[0]}, ${g[1]})`;
}

function calculerProgression(s) {
    let total = 0, maitrisees = 0, difficiles = 0;
    if (s.type === 'texte') {
        total = (s.cartes || []).length;
        for (let i = 0; i < total; i++) {
            const e = s.etat && s.etat[i];
            if (e && e.box >= 4) maitrisees++;
            if (e && e.difficile) difficiles++;
        }
    } else {
        (s.pages || []).forEach((page, pi) => {
            page.zones.forEach((z, zi) => {
                total++;
                const e = s.etat && s.etat[pi + '_' + zi];
                if (e && e.box >= 4) maitrisees++;
                if (e && e.difficile) difficiles++;
            });
        });
    }
    return { maitrisees, total, difficiles };
}

function vignetteSupport(s) {
    if (s.type === 'texte') return '';
    return (s.pages && s.pages[0] && s.pages[0].image) || '';
}

const PLAFOND_PAR_JOUR = 20;

function calculerResumeAujourdhui() {
    const today = todayStr();
    let dueImage = 0, dueTexte = 0, supportsConcernes = new Set();
    supports.forEach(s => {
        if (s.type === 'texte') {
            (s.cartes || []).forEach((c, i) => {
                const e = s.etat && s.etat[i];
                if (e && e.nextDue <= today) { dueTexte++; supportsConcernes.add(s.id); }
            });
        } else {
            (s.pages || []).forEach((page, pi) => {
                page.zones.forEach((z, zi) => {
                    const e = s.etat && s.etat[pi + '_' + zi];
                    if (e && e.nextDue <= today) { dueImage++; supportsConcernes.add(s.id); }
                });
            });
        }
    });
    return { dueImage, dueTexte, total: dueImage + dueTexte, supports: supportsConcernes.size };
}

// Prochaine évaluation à venir (date >= aujourd'hui), la plus proche.
// Retourne l'objectif enrichi de `date` (Date) et `diffJ` (jours restants), ou null.
function trouverProchaineEvaluation() {
    if (!objectifs || !objectifs.length) return null;
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const prochaine = objectifs
        .filter(o => o.dateEval)
        .map(o => ({ ...o, date: new Date(o.dateEval + 'T00:00:00') }))
        .filter(o => o.date >= today)
        .sort((a, b) => a.date - b.date)[0];
    if (!prochaine) return null;
    prochaine.diffJ = Math.round((prochaine.date - today) / 86400000);
    return prochaine;
}

function afficherTableauBord() {
    const r = calculerResumeAujourdhui();
    const nb = Math.min(r.total, PLAFOND_PAR_JOUR);

    // Nombre
    const nombreEl = document.getElementById('ajNombre');
    if (nombreEl) nombreEl.textContent = nb;

    // Sous-titre
    const sousEl = document.getElementById('ajSous');
    if (sousEl) {
        if (r.total === 0) {
            sousEl.textContent = 'Rien à réviser aujourd\'hui, bravo ! 🎉';
        } else {
            const parties = [];
            if (r.dueTexte > 0) parties.push(r.dueTexte + ' flashcard' + (r.dueTexte > 1 ? 's' : ''));
            if (r.dueImage > 0) parties.push(r.dueImage + ' zone' + (r.dueImage > 1 ? 's' : '') + ' image');
            sousEl.textContent = parties.join(' · ');
        }
    }

    // Durée estimée (~18 secondes par élément)
    const dureeEl = document.getElementById('dureeEstimee');
    if (dureeEl && nb > 0) {
        const minutes = Math.max(1, Math.round(nb * 18 / 60));
        dureeEl.textContent = '~' + minutes + ' min';
        dureeEl.style.display = '';
    } else if (dureeEl) dureeEl.style.display = 'none';

    // Streak : compter les jours actifs cette semaine
    const streakEl = document.getElementById('streakJours');
    const swEl = document.getElementById('streakSemaine');
    const jours = streakActuel.jours;
    const joursActifsSemaine = Math.min(jours, 7);

    if (streakEl) {
        if (jours === 0) streakEl.textContent = 'Commence aujourd\'hui !';
        else if (jours === 1) streakEl.textContent = 'Révisé aujourd\'hui 👏';
        else streakEl.textContent = joursActifsSemaine + ' fois cette semaine';
    }

    // Barre des 7 jours — styles inline pour garantir le rendu
    if (swEl && jours > 0) {
        const LETTRES = ['L','M','M','J','V','S','D'];
        const today = new Date();
        const jourSemaine = today.getDay() === 0 ? 6 : today.getDay() - 1;
        swEl.style.cssText = 'display:flex;flex-direction:row;align-items:center;justify-content:space-between;background:#fff;border-radius:16px;padding:12px 16px;margin-bottom:12px;box-shadow:0 1px 3px rgba(0,0,0,0.08);gap:12px;';
        swEl.innerHTML =
            '<div style="display:flex;align-items:center;gap:9px;flex-shrink:0;">'
            + '<span style="font-size:26px;line-height:1;">🔥</span>'
            + '<div><div style="font-size:20px;font-weight:800;color:#FF9500;line-height:1;">' + joursActifsSemaine + '</div>'
            + '<div style="font-size:11px;color:#8E8E93;margin-top:1px;">cette semaine</div></div>'
            + '</div>'
            + '<div style="display:flex;flex-direction:row;align-items:flex-end;gap:5px;">'
            + LETTRES.map((l, i) => {
                const actif = i <= jourSemaine && i >= jourSemaine - joursActifsSemaine + 1;
                return '<div style="display:flex;flex-direction:column;align-items:center;gap:3px;">'
                    + '<div style="width:20px;height:5px;border-radius:3px;background:' + (actif ? '#FF9500' : '#E5E5EA') + ';"></div>'
                    + '<div style="font-size:9px;font-weight:600;color:#8E8E93;">' + l + '</div>'
                    + '</div>';
            }).join('')
            + '</div>';
    } else if (swEl) swEl.style.display = 'none';

    // Point 1 — plan de révision ancré dans l'évaluation : alerte contrôle
    // actionnable si agenda actif et évaluation proche (≤ 7 jours).
    const alerteEl = document.getElementById('alerteControle');
    if (alerteEl && objectifs.length > 0) {
        const prochaine = trouverProchaineEvaluation();
        if (prochaine) {
            const diffJ = prochaine.diffJ;
            if (diffJ <= 7) {
                const sujet = prochaine.matiere || prochaine.titre;
                const supportsLies = (prochaine.supportIds || []).length
                    ? supports.filter(s => prochaine.supportIds.includes(s.id))
                    : [];

                let aConsolider = 0, aConsoliderTexte = 0, aConsoliderImage = 0;
                supportsLies.forEach(s => {
                    const p = calculerProgression(s);
                    const reste = p.total - p.maitrisees;
                    aConsolider += reste;
                    if (s.type === 'texte') aConsoliderTexte += reste;
                    else aConsoliderImage += reste;
                });

                const quand = diffJ === 0 ? "aujourd'hui" : diffJ === 1 ? 'demain' : 'dans ' + diffJ + ' jours';
                let msg = '📅 Contrôle de ' + sujet + ' ' + quand;
                if (supportsLies.length && aConsolider > 0) {
                    const unite = aConsoliderTexte > 0 && aConsoliderImage > 0 ? 'élément'
                        : aConsoliderImage > 0 ? 'zone' : 'carte';
                    msg += ' — ' + aConsolider + ' ' + unite + (aConsolider > 1 ? 's' : '') + ' à consolider';
                } else if (supportsLies.length) {
                    msg += ' — tout est déjà maîtrisé 🎉';
                }
                document.getElementById('alerteControleTexte').textContent = msg;

                const btn = document.getElementById('alerteControleBtn');
                if (btn) {
                    const peutReviser = supportsLies.length > 0 && aConsolider > 0;
                    btn.style.display = peutReviser ? '' : 'none';
                    btn.dataset.objectifId = prochaine.id;
                }
                alerteEl.style.display = '';
            } else alerteEl.style.display = 'none';
        } else alerteEl.style.display = 'none';
    } else if (alerteEl) alerteEl.style.display = 'none';

    // Bouton Commencer (cartes du jour)
    const btnCommencer = document.getElementById('btnCommencer');
    if (btnCommencer) btnCommencer.style.display = nb > 0 ? '' : 'none';

    // Bouton Tout réviser (session mélangée, si des flashcards existent)
    const btnTout = document.getElementById('btnToutReviser');
    if (btnTout) {
        const hasFlash = supports.some(s => s.type === 'texte' && s.cartes && s.cartes.length > 0);
        btnTout.style.display = hasFlash ? '' : 'none';
    }
}

function afficherAccueil() {
    afficherVue('accueil');
    afficherTableauBord();
    verifierRappelSauvegarde();
    const liste = document.getElementById('listeSupports');
    if (supports.length === 0) {
        liste.innerHTML = '<div class="vide">Tu n\'as pas encore de fiche. Tape le + pour commencer !</div>';
        return;
    }

    // Séparer supports avec révisions dues vs à jour
    const aujourd = todayStr();
    const supportsDus = supports.filter(s => {
        if (s.type === 'texte') {
            return (s.cartes || []).some((c, i) => {
                const e = s.etat && s.etat[i];
                return !e || !e.nextDue || e.nextDue <= aujourd;
            });
        } else {
            return (s.pages || []).some((p, pi) =>
                (p.zones || []).some((z, zi) => {
                    const e = s.etat && s.etat[pi + '_' + zi];
                    return !e || !e.nextDue || e.nextDue <= aujourd;
                })
            );
        }
    });
    const supportsAJour = supports.filter(s => !supportsDus.includes(s));

    if (supportsDus.length === 0) {
        liste.innerHTML = `<div style="text-align:center;padding:20px;color:var(--gris-texte);font-size:13px;">
            ✅ Tous tes supports sont à jour !<br>
            <button onclick="goTab('supports')" style="margin-top:10px;background:none;border:none;color:var(--bleu);font-size:13px;cursor:pointer;">Voir tous mes supports →</button>
        </div>`;
        return;
    }

    const renderSupport = (s) => {
        const { maitrisees, total } = calculerProgression(s);
        const pct = total > 0 ? Math.round(maitrisees / total * 100) : 0;
        const r = 13, circonf = 2 * Math.PI * r;
        const dash = (pct / 100) * circonf;
        const couleur = pct >= 80 ? '#34C759' : pct >= 40 ? '#FF9500' : '#007AFF';
        const dues = s.type === 'texte'
            ? (s.cartes || []).filter((c, i) => { const e = s.etat && s.etat[i]; return !e || !e.nextDue || e.nextDue <= aujourd; }).length
            : (s.pages || []).reduce((a, p, pi) => a + (p.zones || []).filter((z, zi) => { const e = s.etat && s.etat[pi + '_' + zi]; return !e || !e.nextDue || e.nextDue <= aujourd; }).length, 0);
        const unite = s.type === 'texte' ? 'carte' : 'zone';
        return `<div class="carte-support" data-id="${s.id}" style="cursor:pointer;">
            ${vignetteSupport(s)
                ? `<img src="${vignetteSupport(s)}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:10px;flex-shrink:0;">`
                : `<div style="width:44px;height:44px;border-radius:10px;background:#EAF3FF;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0;">${s.type === 'texte' ? '🗒️' : '🖼️'}</div>`
            }
            <div style="flex:1;min-width:0;">
                <div style="font-weight:600;font-size:14px;color:var(--texte);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${echapperHtml(s.nom)}</div>
                <div style="font-size:11px;color:var(--rouge);margin-top:2px;font-weight:500;">${dues} ${unite}${dues > 1 ? 's' : ''} à réviser</div>
            </div>
            <div style="position:relative;width:34px;height:34px;flex-shrink:0;">
                <svg viewBox="0 0 30 30" width="34" height="34" style="display:block;">
                    <circle cx="15" cy="15" r="${r}" fill="none" stroke="#E5E5EA" stroke-width="3"/>
                    <circle cx="15" cy="15" r="${r}" fill="none" stroke="${couleur}" stroke-width="3"
                        stroke-dasharray="${dash.toFixed(1)} ${(circonf - dash).toFixed(1)}"
                        stroke-linecap="round" transform="rotate(-90 15 15)"/>
                </svg>
                <div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:8px;font-weight:700;color:${couleur};">${pct}%</div>
            </div>
        </div>`;
    };

    // Grouper les supports dus par matière
    const parMatiere = {};
    supportsDus.forEach(s => {
        const m = s.matiere || 'Autre';
        if (!parMatiere[m]) parMatiere[m] = [];
        parMatiere[m].push(s);
    });
    const matieresPresentes = ORDRE_MATIERES.filter(m => parMatiere[m]);
    Object.keys(parMatiere).forEach(m => { if (!matieresPresentes.includes(m)) matieresPresentes.push(m); });

    let html = matieresPresentes.map(m => `
        <div class="titre-matiere">${ICONES_MATIERES[m] || '📦'} ${m}</div>
        ${parMatiere[m].map(s => renderSupport(s)).join('')}
    `).join('');

    if (supportsAJour.length > 0) {
        html += `<button onclick="goTab('supports')" style="width:100%;text-align:center;padding:12px;background:none;border:1px dashed var(--bord-fort);border-radius:12px;color:var(--gris-texte);font-size:13px;cursor:pointer;font-family:inherit;margin-top:4px;">
            ✅ ${supportsAJour.length} support${supportsAJour.length > 1 ? 's' : ''} à jour · Voir tous mes supports →
        </button>`;
    }

    liste.innerHTML = html;

    liste.querySelectorAll('.carte-support').forEach(carte => {
        const id = carte.getAttribute('data-id');
        carte.addEventListener('click', () => ouvrirRevision(id));
    });
    afficherEspaceStockage();
}

const CLE_REJOUER_RATEES = 'memo_rejouer_ratees';

function rejouerRateesActif() {
    return localStorage.getItem(CLE_REJOUER_RATEES) === '1';
}

function changerRejouerRatees(actif) {
    localStorage.setItem(CLE_REJOUER_RATEES, actif ? '1' : '0');
}

function chargerPreferenceRejouerRatees() {
    const champ = document.getElementById('champRejouerRatees');
    if (champ) champ.checked = rejouerRateesActif();
}

/* ---------------- Fonction cachée : générer des flashcards par IA ----------------
   Débloquée en tapant 5 fois de suite sur la mention "Application conçue par..."
   en bas de Réglages, puis en entrant le code. Ne fait AUCUN appel réseau/IA
   depuis l'app elle-même (ce serait exposer une clé API dans le code public
   du site, récupérable par n'importe qui) : le bouton copie simplement un
   prompt tout prêt, à coller dans une IA séparée avec une photo de cours. */
const CODE_SECRET_IA = 'Otisbellamy5@';
const CLE_DEBLOCAGE_IA = 'memo_ia_debloquee';
let tapsFooterSecret = 0;
let tapsFooterTimer = null;

function tapFooterSecret() {
    tapsFooterSecret++;
    clearTimeout(tapsFooterTimer);
    tapsFooterTimer = setTimeout(() => { tapsFooterSecret = 0; }, 2500);
    if (tapsFooterSecret >= 5) {
        tapsFooterSecret = 0;
        const saisie = prompt('Code ?');
        if (saisie === null) return;
        if (saisie === CODE_SECRET_IA) {
            localStorage.setItem(CLE_DEBLOCAGE_IA, '1');
            verifierDeblocageIA();
            afficherToastMsg('🪄 Fonction débloquée sur cet appareil.', 2500);
        } else {
            alert('Code incorrect.');
        }
    }
}

function verifierDeblocageIA() {
    const ligne = document.getElementById('ligneGenerationIA');
    if (ligne) ligne.style.display = localStorage.getItem(CLE_DEBLOCAGE_IA) === '1' ? '' : 'none';
}

const PROMPT_GENERATION_IA = `Tu es un assistant qui transforme une photo de cours (manuscrit ou imprimé) en flashcards de révision, au format JSON exact utilisé par l'application "Mémo Révisions".

## Ta tâche

1. Lis attentivement le contenu de la ou des photos fournies.
2. Extrais les notions clés sous forme de paires question/réponse, adaptées à de la révision par répétition espacée (une notion précise par carte, pas de question fourre-tout).
3. Génère un fichier JSON strictement conforme au format ci-dessous.

## Règles de rigueur (important)

- N'invente jamais un chiffre, une date ou un fait qui n'est pas clairement lisible sur la photo. Si un passage est illisible ou ambigu, ignore-le plutôt que de deviner — mieux vaut moins de cartes mais fiables.
- Si l'écriture manuscrite est incertaine sur un mot ou un nombre précis, signale-le à la fin de ta réponse dans une liste séparée ("Points à vérifier"), plutôt que de l'intégrer tel quel dans une carte.
- Une carte = une seule notion. Découpe les phrases longues ou les énumérations en plusieurs cartes plutôt qu'une carte avec 5 sous-parties.
- Les réponses peuvent être multi-lignes (utilise \\n dans le JSON) pour structurer une réponse en plusieurs points, mais reste concis — une carte se lit en quelques secondes.
- Formule les questions de façon autonome (compréhensibles sans avoir le cours sous les yeux).
- Ne recopie pas mot pour mot de longs passages d'un manuel scolaire (droits d'auteur) — reformule avec tes propres mots à partir des notes.

## Format JSON exact à produire

\`\`\`json
{
  "type": "sauvegarde-memo-revisions",
  "version": 1,
  "exporteLe": "AAAA-MM-JJTHH:mm:ss.000Z",
  "supports": [{
    "id": "identifiant-court-en-minuscules-avec-tirets",
    "nom": "Titre court de la fiche",
    "matiere": "Maths",
    "chapitre": "Ch. X — Nom du chapitre",
    "type": "texte",
    "etat": {},
    "mode": "simple",
    "creeLe": 1700000000000,
    "cartes": [
      { "question": "...", "reponse": "..." }
    ]
  }]
}
\`\`\`

### Précisions sur les champs

- id : un identifiant unique, en minuscules, mots séparés par des tirets (ex. "ses-pib-croissance-001"). Invente-le à partir du sujet.
- nom : titre affiché de la fiche dans l'app (ex. "PIB et croissance économique").
- matiere : une valeur parmi Français, Maths, Histoire-Géo-EMC, Anglais, Espagnol, EMI, Sciences, SVT, Sciences physiques, Latin, Éducation musicale, Arts plastiques, Autre — ou une matière libre si aucune ne convient (ex. "SES" pour un lycéen), l'app l'accepte aussi.
- chapitre : facultatif mais recommandé, courte étiquette du chapitre concerné.
- etat : toujours un objet vide {} (l'app initialise elle-même le suivi de progression).
- mode : toujours "simple".
- creeLe : un timestamp Unix en millisecondes (une valeur approximative de "maintenant" convient).
- cartes : la liste des flashcards, chacune avec uniquement question et reponse (pas d'autres champs).

## Ce que tu dois me rendre

1. Le JSON complet, dans un bloc de code, prêt à copier.
2. En dessous, une liste "Points à vérifier" si certains passages de la photo étaient illisibles ou incertains (sinon, indique "Aucun point d'incertitude").`;

function lancerPromptGenerationIA() {
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(PROMPT_GENERATION_IA)
            .then(() => afficherToastMsg('📋 Prompt copié !', 2500))
            .catch(() => alert(PROMPT_GENERATION_IA));
    } else {
        alert(PROMPT_GENERATION_IA);
    }
    setTimeout(() => {
        alert("Prochaines étapes :\n\n1. Ouvre une IA capable de lire des images (Claude, ChatGPT...)\n2. Colle le prompt (déjà copié) + joins la photo du cours\n3. Récupère le JSON produit, enregistre-le en .json\n4. Dans l'app : bouton + → Importer des flashcards");
    }, 300);
}

async function afficherEspaceStockage() {
    chargerPreferenceRejouerRatees();
    // "espaceStockage" (accueil) et "espaceStockageReglages" (onglet Aa) sont
    // deux emplacements distincts pour le même résumé — avant, les deux
    // portaient le même id "espaceStockage", donc document.getElementById
    // ne renvoyait que le premier (celui de l'accueil) et le second restait
    // vide en permanence. On met maintenant à jour les deux séparément.
    const elements = ['espaceStockage', 'espaceStockageReglages']
        .map(id => document.getElementById(id))
        .filter(Boolean);

    if ('caches' in window) {
        try {
            // Juste après une toute première installation (ex. onglet privé
            // fraîchement ouvert), le service worker peut ne pas avoir encore
            // fini de remplir son cache au moment où cette fonction s'exécute :
            // caches.keys() renvoie alors un tableau vide et le numéro de
            // version affiché reste bloqué sur la valeur codée en dur dans le
            // HTML (potentiellement une ancienne version), ce qui donne
            // l'impression trompeuse que l'app ne s'est pas mise à jour alors
            // que le code chargé est bien le bon. On attend donc que le
            // service worker soit actif avant de lire les clés du cache.
            if (navigator.serviceWorker) {
                await Promise.race([
                    navigator.serviceWorker.ready,
                    new Promise((resolve) => setTimeout(resolve, 2000))
                ]);
            }
            // Seuls les caches "memo-eleve-v123" comptent : le cache des
            // formules (memo-eleve-vendor-...) n'est pas une version de l'app.
            const keys = (await caches.keys()).filter(k => /^memo-eleve-v\d+$/.test(k));
            const versionEl = document.getElementById('versionApp');
            if (versionEl && keys.length > 0) {
                versionEl.textContent = keys[keys.length - 1].replace('memo-eleve-', '');
            }
        } catch(e) { /* tant pis */ }
    }

    if (!elements.length) return;

    // Calculer la taille réelle des données de l'app (plus fiable que l'estimate Safari)
    try {
        const json = JSON.stringify({ supports, objectifs });
        const octets = new Blob([json]).size;
        const affichage = octets < 1024 * 1024
            ? Math.round(octets / 1024) + ' Ko'
            : (octets / (1024 * 1024)).toFixed(1) + ' Mo';
        const html = '💾 Données : <strong>' + affichage + '</strong>'
            + '<span style="color:var(--gris-texte);font-size:11px;display:block;margin-top:2px;">'
            + supports.length + ' fiche' + (supports.length > 1 ? 's' : '')
            + ' · Stockage local sur cet appareil</span>';
        elements.forEach(el => { el.innerHTML = html; });
    } catch(e) {
        elements.forEach(el => { el.textContent = ''; });
    }
}

function definirTexte(id, texte) {
    const el = document.getElementById(id);
    if (el) el.textContent = texte;
}

let idSupportEnEdition = null;

function creerNouveauSupport(typePrefill) {
    idSupportEnEdition = null;
    definirTexte('titreModalSupport', 'Nouvelle fiche');
    definirTexte('btnValiderSupport', 'Créer');
    document.getElementById('champNomSupport').value = '';
    document.getElementById('champChapitreSupport').value = '';
    document.getElementById('champDateEval').value = '';
    document.getElementById('champMatiereSupport').value = 'Français';
    document.getElementById('champTypeSupport').value = typePrefill || 'image';
    document.getElementById('ligneTypeSupport').style.display = '';
    document.getElementById('modalNouveauSupport').classList.add('ouverte');
    setTimeout(() => document.getElementById('champNomSupport').focus(), 50);
}

function ouvrirModifierSupport(id) {
    const s = supports.find(x => x.id === id);
    if (!s) return;
    idSupportEnEdition = id;
    definirTexte('titreModalSupport', 'Modifier la fiche');
    definirTexte('btnValiderSupport', 'Enregistrer');
    document.getElementById('champNomSupport').value = s.nom;
    document.getElementById('champChapitreSupport').value = s.chapitre || '';
    document.getElementById('champMatiereSupport').value = s.matiere || 'Autre';
    document.getElementById('ligneTypeSupport').style.display = 'none';
    document.getElementById('modalNouveauSupport').classList.add('ouverte');
    setTimeout(() => document.getElementById('champNomSupport').focus(), 50);
}

function fermerModalNouveauSupport() {
    document.getElementById('modalNouveauSupport').classList.remove('ouverte');
    idSupportEnEdition = null;
}

function validerNouveauSupport() {
    const nom = document.getElementById('champNomSupport').value.trim() || 'Sans titre';
    const matiere = document.getElementById('champMatiereSupport').value;
    const chapitre = document.getElementById('champChapitreSupport').value.trim();
    const dateEval = document.getElementById('champDateEval').value;

    if (idSupportEnEdition) {
        const s = supports.find(x => x.id === idSupportEnEdition);
        if (s) {
            s.nom = nom;
            s.matiere = matiere;
            s.chapitre = chapitre;
            sauvegarderSupports();
            if (supportActif && supportActif.id === s.id) {
                document.getElementById('titreHeader').textContent = s.nom;
            }
        }
        idSupportEnEdition = null;
        fermerModalNouveauSupport();
        afficherAccueil();
        return;
    }

    const type = document.getElementById('champTypeSupport').value;
    const support = {
        id: genererId(),
        nom: nom,
        matiere: matiere,
        chapitre: chapitre,
        type: type,
        etat: {},
        mode: 'simple',
        creeLe: Date.now()
    };
    if (type === 'texte') {
        support.cartes = [];
    } else {
        support.pages = [{ image: '', zones: [] }];
    }
    supports.push(support);
    sauvegarderSupports();

    // Ajouter dans l'agenda si une date d'évaluation est renseignée
    if (dateEval) {
        const objectif = {
            id: genererId(),
            titre: nom + (matiere ? ' — ' + matiere : ''),
            dateEval: dateEval,
            joursNbr: [1, 3, 7],
            joursPlanning: calculerJoursPlanning(dateEval, [1, 3, 7]),
            faite: false,
            supportId: support.id
        };
        objectifs.push(objectif);
        sauvegarderObjectifs();
    }

    document.getElementById('champDateEval').value = '';
    fermerModalNouveauSupport();
    ouvrirEdition(support.id);
}

let pageActuelle = 0;

function ouvrirEdition(id) {
    supportActif = supports.find(s => s.id === id);
    if (!supportActif) return;
    pageActuelle = 0;
    if (supportActif.type === 'texte') {
        afficherVue('editionTexte');
        chargerEditionTexte();
        return;
    }
    afficherVue('edition');
    chargerCanvasEdition();
}

function ouvrirRevision(id) {
    supportActif = supports.find(s => s.id === id);
    if (!supportActif) return;
    pageActuelle = 0;
    if (supportActif.type === 'texte') {
        if (!supportActif.cartes || supportActif.cartes.length === 0) {
            alert("Cette fiche n'a pas encore de carte. Ajoute-en d'abord.");
            ouvrirEdition(id);
            return;
        }
        afficherVue('revisionCarte');
        construireVueRevisionCarte(supportActif.cartes.map((c, i) => ({ support: supportActif, idx: i })));
        return;
    }
    const totalZones = (supportActif.pages || []).reduce((acc, p) => acc + p.zones.length, 0);
    if (!supportActif.pages || supportActif.pages.length === 0 || totalZones === 0) {
        alert("Cette fiche n'a pas encore d'image ou de zones. Ajoute-les d'abord.");
        ouvrirEdition(id);
        return;
    }
    afficherVue('revision');
    construireVueRevision();
}

// Cartes réversibles : n'importe quelle fiche flashcards non vide peut être
// révisée dans les deux sens, proposés côte à côte au moment de choisir
// (menu ⋯ ou écran d'édition) — pas de réglage à activer au préalable.
// Progression SM-2 propre à ce sens (voir cleEtatItem), indépendante du sens
// normal : un élève peut très bien maîtriser une direction sans l'autre.
function demarrerRevisionInverse(id) {
    const s = supports.find(x => x.id === id);
    if (!s || s.type !== 'texte' || !s.cartes || s.cartes.length === 0) return;
    supportActif = s;
    pageActuelle = 0;
    afficherVue('revisionCarte');
    construireVueRevisionCarte(s.cartes.map((c, i) => ({ support: s, idx: i, inverse: true })));
}

/* ---------------- Édition : pages, zoom, zones ---------------- */

function pageEnCours() {
    return supportActif.pages[pageActuelle];
}

function majNavigateurPages(prefixeId) {
    const total = supportActif.pages.length;
    const el = document.getElementById(prefixeId + 'IndicateurPage');
    if (el) {
        el.textContent = 'Page ' + (pageActuelle + 1) + '/' + total;
    }
    const btnPrec = document.getElementById(prefixeId + 'PagePrecedente');
    const btnSuiv = document.getElementById(prefixeId + 'PageSuivante');
    if (btnPrec) btnPrec.disabled = (pageActuelle === 0);
    if (btnSuiv) btnSuiv.disabled = (pageActuelle === total - 1);

    // Masquer le navigateur si une seule page, le mettre en valeur sinon
    const nav = btnPrec && btnPrec.closest('.segment-group');
    if (nav) {
        nav.style.display = total > 1 ? '' : 'none';
        if (total > 1 && prefixeId === 'revision') {
            nav.style.background = 'var(--bleu-clair)';
            nav.style.borderRadius = '12px';
            nav.style.padding = '4px 8px';
        }
    }
}

function pagePrecedenteEdition() {
    if (pageActuelle > 0) { pageActuelle--; chargerCanvasEdition(); }
}
function pageSuivanteEdition() {
    if (pageActuelle < supportActif.pages.length - 1) { pageActuelle++; chargerCanvasEdition(); }
}

function supprimerPageActuelle() {
    if (supportActif.pages.length <= 1) { alert("Impossible de supprimer la dernière page d'une fiche — supprime plutôt la fiche entière depuis l'accueil."); return; }
    if (!confirm('Supprimer cette page et ses zones ?')) return;
    supportActif.pages.splice(pageActuelle, 1);
    // Recalage des clés d'état Leitner : celles des pages après la page supprimée décalent d'un index.
    const nouvelEtat = {};
    Object.keys(supportActif.etat || {}).forEach(cle => {
        const [p, z] = cle.split('_').map(Number);
        if (p < pageActuelle) nouvelEtat[cle] = supportActif.etat[cle];
        else if (p > pageActuelle) nouvelEtat[(p - 1) + '_' + z] = supportActif.etat[cle];
        // les entrées de la page supprimée (p === pageActuelle) sont simplement abandonnées
    });
    supportActif.etat = nouvelEtat;
    if (pageActuelle >= supportActif.pages.length) pageActuelle = supportActif.pages.length - 1;
    sauvegarderSupports();
    chargerCanvasEdition();
}

function chargerCanvasEdition() {
    canvasEl.innerHTML = '';
    zoneSelectionnee = null;
    manipZone = null;
    const page = pageEnCours();
    if (page && page.image) {
        const img = document.createElement('img');
        img.onload = () => {
            imgNaturalW = img.naturalWidth;
            imgNaturalH = img.naturalHeight;
            zoomReset();
            redessinerZonesEdition();
        };
        img.src = page.image;
        canvasEl.appendChild(img);
    }
    majCompteurZonesEdition();
    majNavigateurPages('edition');
    majOnboardingZone();
}

/* ── Micro-onboarding : première zone à tracer ── */
const CLE_ONBOARDING_ZONE = 'memo_onboarding_zone_vu';

function majOnboardingZone() {
    const el = document.getElementById('onboardingZone');
    if (!el) return;
    const page = pageEnCours();
    const aMontrer = page && page.zones.length === 0 && !localStorage.getItem(CLE_ONBOARDING_ZONE);
    el.style.display = aMontrer ? '' : 'none';
}

function masquerOnboardingZone() {
    localStorage.setItem(CLE_ONBOARDING_ZONE, '1');
    const el = document.getElementById('onboardingZone');
    if (el) el.style.display = 'none';
}

function ajouterPageDepuisImage(dataUrlFinal) {
    const derniere = supportActif.pages[supportActif.pages.length - 1];
    if (supportActif.pages.length === 1 && derniere && derniere.image === '' && derniere.zones.length === 0) {
        derniere.image = dataUrlFinal;
        pageActuelle = 0;
    } else {
        supportActif.pages.push({ image: dataUrlFinal, zones: [] });
        pageActuelle = supportActif.pages.length - 1;
    }
    sauvegarderSupports();
    chargerCanvasEdition();
}

document.getElementById('inputPhotoNouvellePage').onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        // Toujours ajouter une NOUVELLE page
        const lancer = (dataUrl) => {
            supportActif.pages.push({ image: dataUrl, zones: [] });
            pageActuelle = supportActif.pages.length - 1;
            sauvegarderSupports();
            chargerCanvasEdition();
            afficherToastMsg('📷 Page ' + supportActif.pages.length + ' ajoutée');
        };
        ouvrirRecadrageAvecCallback(ev.target.result, lancer);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
};

document.getElementById('inputPhoto').onchange = (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
        ouvrirRecadrage(ev.target.result);
    };
    reader.readAsDataURL(file);
    e.target.value = '';
};

let pdfJsCharge = false;
function chargerPdfJs() {
    return new Promise((resolve, reject) => {
        if (window.pdfjsLib) { pdfJsCharge = true; resolve(); return; }
        const script = document.createElement('script');
        script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
        script.onload = () => {
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
            pdfJsCharge = true;
            resolve();
        };
        script.onerror = () => reject(new Error('chargement impossible'));
        document.head.appendChild(script);
    });
}

function redimensionnerCanvas(source, maxW) {
    let w = source.width, h = source.height;
    if (w <= maxW) return source;
    h = Math.round(h * maxW / w); w = maxW;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(source, 0, 0, w, h);
    return c;
}

document.getElementById('inputPdf').onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    e.target.value = '';
    if (!pdfJsCharge) {
        try { await chargerPdfJs(); }
        catch (err) {
            alert("Impossible de charger le lecteur PDF — vérifie ta connexion internet (cette fonction a besoin du réseau, contrairement au reste de l'app).");
            return;
        }
    }
    const reader = new FileReader();
    reader.onload = async (ev) => {
        try {
            const pdf = await window.pdfjsLib.getDocument({ data: ev.target.result }).promise;
            const nPages = pdf.numPages;
            for (let n = 1; n <= nPages; n++) {
                const page = await pdf.getPage(n);
                const viewport = page.getViewport({ scale: 2 });
                const canvasPage = document.createElement('canvas');
                canvasPage.width = viewport.width;
                canvasPage.height = viewport.height;
                await page.render({ canvasContext: canvasPage.getContext('2d'), viewport: viewport }).promise;
                const finalCanvas = redimensionnerCanvas(canvasPage, 1280);
                const dataUrl = finalCanvas.toDataURL('image/jpeg', 0.85);
                // Ajouter la page sans rafraîchir le canvas à chaque fois
                const derniere = supportActif.pages[supportActif.pages.length - 1];
                if (supportActif.pages.length === 1 && derniere && derniere.image === '' && derniere.zones.length === 0) {
                    derniere.image = dataUrl;
                } else {
                    supportActif.pages.push({ image: dataUrl, zones: [] });
                }
            }
            // Aller à la première page et rafraîchir une seule fois
            pageActuelle = 0;
            sauvegarderSupports();
            chargerCanvasEdition();
            afficherToastMsg('✅ ' + nPages + ' page' + (nPages > 1 ? 's' : '') + ' importée' + (nPages > 1 ? 's' : '') + ' avec succès');
        } catch (err) {
            alert('Erreur lors de la lecture du PDF : ' + err.message);
        }
    };
    reader.readAsArrayBuffer(file);
};

document.getElementById('champReponseEcrire').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (document.getElementById('champReponseEcrire').disabled) questionSuivanteEcrire();
    else validerEcrire();
});

/* ---------------- Recadrage avant utilisation ---------------- */

let imgRecadrageNaturalW = 0, imgRecadrageNaturalH = 0;
let cropRect = null;
let startXCrop, startYCrop, currentRectCrop, drawingCrop = false;
const canvasRecadrageEl = document.getElementById('canvasRecadrage');

function ouvrirRecadrage(dataUrlOriginal) {
    cropRect = null;
    canvasRecadrageEl.querySelectorAll('.rect-crop').forEach(el => el.remove());
    const img = document.getElementById('imgRecadrage');
    img.onload = () => {
        imgRecadrageNaturalW = img.naturalWidth;
        imgRecadrageNaturalH = img.naturalHeight;
    };
    img.src = dataUrlOriginal;
    afficherVue('recadrage');
}

function posRelativeCrop(e) {
    const c = (e.touches && e.touches.length > 0) ? e.touches[0]
        : (e.changedTouches && e.changedTouches.length > 0) ? e.changedTouches[0] : e;
    const img = document.getElementById('imgRecadrage');
    const rect = img.getBoundingClientRect();
    return { x: c.clientX - rect.left, y: c.clientY - rect.top, canvasW: rect.width, canvasH: rect.height };
}

function handleStartCrop(e) {
    if (e.type === 'touchstart') e.preventDefault();
    canvasRecadrageEl.querySelectorAll('.rect-crop').forEach(el => el.remove());
    const p = posRelativeCrop(e);
    startXCrop = p.x; startYCrop = p.y; drawingCrop = true;
    currentRectCrop = document.createElement('div');
    currentRectCrop.className = 'rect-crop';
    currentRectCrop.style.left = startXCrop + 'px';
    currentRectCrop.style.top = startYCrop + 'px';
    canvasRecadrageEl.appendChild(currentRectCrop);
}

function handleMoveCrop(e) {
    if (!drawingCrop || !currentRectCrop) return;
    if (e.type === 'touchmove') e.preventDefault();
    const p = posRelativeCrop(e);
    const w = p.x - startXCrop, h = p.y - startYCrop;
    currentRectCrop.style.left = (w < 0 ? p.x : startXCrop) + 'px';
    currentRectCrop.style.top = (h < 0 ? p.y : startYCrop) + 'px';
    currentRectCrop.style.width = Math.abs(w) + 'px';
    currentRectCrop.style.height = Math.abs(h) + 'px';
}

function handleEndCrop(e) {
    if (!drawingCrop || !currentRectCrop) { drawingCrop = false; return; }
    drawingCrop = false;
    const p = posRelativeCrop(e);
    const w = p.x - startXCrop, h = p.y - startYCrop;
    const x = w < 0 ? p.x : startXCrop, y = h < 0 ? p.y : startYCrop;
    const width = Math.abs(w), height = Math.abs(h);
    if (width < 12 || height < 12) {
        currentRectCrop.remove();
        currentRectCrop = null;
        cropRect = null;
        return;
    }
    cropRect = {
        xPct: (x / p.canvasW) * 100,
        yPct: (y / p.canvasH) * 100,
        wPct: (width / p.canvasW) * 100,
        hPct: (height / p.canvasH) * 100
    };
}

canvasRecadrageEl.addEventListener('mousedown', handleStartCrop);
canvasRecadrageEl.addEventListener('mousemove', handleMoveCrop);
window.addEventListener('mouseup', handleEndCrop);
canvasRecadrageEl.addEventListener('touchstart', handleStartCrop, { passive: false });
canvasRecadrageEl.addEventListener('touchmove', handleMoveCrop, { passive: false });
window.addEventListener('touchend', handleEndCrop);

function reinitialiserCadrage() {
    cropRect = null;
    canvasRecadrageEl.querySelectorAll('.rect-crop').forEach(el => el.remove());
}

function appliquerCadrageEtStocker(callback) {
    const img = document.getElementById('imgRecadrage');

    // Si l'image n'est pas encore chargée (tap rapide sur "Image entière"), on attend.
    function faireCadrage() {
        const nW = img.naturalWidth, nH = img.naturalHeight;
        if (!nW || !nH) {
            // Sécurité : si toujours 0 après chargement, on utilise les dimensions affichées
            imgRecadrageNaturalW = nW || img.width;
            imgRecadrageNaturalH = nH || img.height;
        }
        let sx = 0, sy = 0, sw = imgRecadrageNaturalW, sh = imgRecadrageNaturalH;
        if (cropRect) {
            sx = cropRect.xPct / 100 * imgRecadrageNaturalW;
            sy = cropRect.yPct / 100 * imgRecadrageNaturalH;
            sw = cropRect.wPct / 100 * imgRecadrageNaturalW;
            sh = cropRect.hPct / 100 * imgRecadrageNaturalH;
        }
        if (!sw || !sh) { sw = imgRecadrageNaturalW; sh = imgRecadrageNaturalH; sx = 0; sy = 0; }
        const maxW = 1280;
        let w = sw, h = sh;
        if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(w));
        c.height = Math.max(1, Math.round(h));
        c.getContext('2d').drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
        callback(c.toDataURL('image/jpeg', 0.82));
    }

    if (img.complete && img.naturalWidth > 0) {
        imgRecadrageNaturalW = img.naturalWidth;
        imgRecadrageNaturalH = img.naturalHeight;
        faireCadrage();
    } else {
        const ancienOnload = img.onload;
        img.onload = () => {
            imgRecadrageNaturalW = img.naturalWidth;
            imgRecadrageNaturalH = img.naturalHeight;
            if (ancienOnload) ancienOnload();
            faireCadrage();
        };
    }
}

let _recadrageCallback = null;

function ouvrirRecadrageAvecCallback(dataUrlOriginal, callback) {
    _recadrageCallback = callback;
    ouvrirRecadrage(dataUrlOriginal);
}

function validerCadrage() {
    const cb = _recadrageCallback;
    _recadrageCallback = null;
    appliquerCadrageEtStocker((dataUrlFinal) => {
        afficherVue('edition');
        if (cb) {
            cb(dataUrlFinal);
        } else {
            ajouterPageDepuisImage(dataUrlFinal);
        }
    });
}

function passerCadrage() {
    cropRect = null;
    validerCadrage();
}

function annulerCadrage() {
    afficherVue('edition');
    chargerCanvasEdition();
}

function appliquerZoom() {
    const img = canvasEl.querySelector('img');
    if (!img || !imgNaturalW) return;
    img.style.width = (imgNaturalW * zoomLevel) + 'px';
    img.style.height = 'auto';
    document.getElementById('zoomLabel').textContent = Math.round(zoomLevel * 100) + '%';
    document.getElementById('zoomSlider').value = Math.round(zoomLevel * 100);
    redessinerZonesEdition();
}
// ➕ / ➖ : un appui = 25 % de plus ou de moins (avant : 1 %, imperceptible),
// en gardant le centre de la partie visible au même endroit.
function zoomIn() { zoomAutourDe(zoomLevel * 1.25); }
function zoomOut() { zoomAutourDe(zoomLevel / 1.25); }

// Change le zoom en gardant fixe, à l'écran, le point de l'image situé en
// (ecranX, ecranY) — par défaut le centre de la partie visible du cadre.
function zoomAutourDe(nouveauZoom, ecranX, ecranY) {
    const img = canvasEl.querySelector('img');
    if (!img || !imgNaturalW) return;
    const wrapper = document.querySelector('.wrapper-canvas');
    const avant = img.getBoundingClientRect();
    if (ecranX === undefined) {
        const w = wrapper.getBoundingClientRect();
        ecranX = Math.max(avant.left, w.left) + Math.min(avant.width, w.width) / 2;
        ecranY = (Math.max(avant.top, 0) + Math.min(avant.bottom, window.innerHeight)) / 2;
    }
    const fx = (ecranX - avant.left) / avant.width;
    const fy = (ecranY - avant.top) / avant.height;
    zoomLevel = Math.max(0.15, Math.min(3, nouveauZoom));
    appliquerZoom();
    const apres = img.getBoundingClientRect();
    wrapper.scrollLeft += (apres.left + fx * apres.width) - ecranX;
    window.scrollBy(0, (apres.top + fy * apres.height) - ecranY);
}

/* ── Zoom et déplacement à deux doigts (iPad), pincement du trackpad (Mac) ──
   Un doigt trace une zone ; deux doigts pincent pour zoomer et glissent pour
   se déplacer dans l'image zoomée. */
let pincement = null;

function centreEtEcart(touches) {
    const a = touches[0], b = touches[1];
    return {
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
        d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1
    };
}

function annulerTraceEnCours() {
    drawing = false;
    manipZone = null;
    if (currentRect) { currentRect.remove(); currentRect = null; }
    if (svgApercu) { svgApercu.remove(); svgApercu = null; }
    cheminLibre = [];
}

function debutPincement(e) {
    const c = centreEtEcart(e.touches);
    pincement = { zoom0: zoomLevel, d0: c.d, x: c.x, y: c.y };
}

function suitePincement(e) {
    if (!pincement) debutPincement(e);
    const c = centreEtEcart(e.touches);
    // Déplacement : on fait suivre l'image au milieu des deux doigts.
    const wrapper = document.querySelector('.wrapper-canvas');
    wrapper.scrollLeft -= c.x - pincement.x;
    window.scrollBy(0, -(c.y - pincement.y));
    pincement.x = c.x; pincement.y = c.y;
    // Zoom : proportionnel à l'écartement des doigts, autour de leur milieu.
    const cible = pincement.zoom0 * c.d / pincement.d0;
    if (Math.abs(cible - zoomLevel) / zoomLevel > 0.01) zoomAutourDe(cible, c.x, c.y);
}

window.addEventListener('touchend', (e) => {
    if (pincement && (!e.touches || e.touches.length < 2)) pincement = null;
});

// Mac : pincement du trackpad (Chrome/Firefox → molette + Ctrl, Safari → gesture*).
canvasEl.addEventListener('wheel', (e) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    zoomAutourDe(zoomLevel * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
}, { passive: false });
let zoomDebutGeste = 1;
canvasEl.addEventListener('gesturestart', (e) => { e.preventDefault(); zoomDebutGeste = zoomLevel; });
canvasEl.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    if (pincement) return; // iPad : déjà géré par les événements tactiles
    zoomAutourDe(zoomDebutGeste * e.scale, e.clientX, e.clientY);
});
function zoomDepuisCurseur(valeurPourcent) { if (!imgNaturalW) return; zoomLevel = Math.max(0.15, Math.min(3, valeurPourcent / 100)); appliquerZoom(); }
function zoomReset() {
    if (!imgNaturalW) return;
    const wrapper = document.querySelector('.wrapper-canvas') || canvasEl.parentElement;
    const largeurDispo = wrapper ? wrapper.clientWidth : window.innerWidth * 0.9;
    const maxL = Math.min(largeurDispo, 1280);
    zoomLevel = Math.min(1, maxL / imgNaturalW);
    appliquerZoom();
}

function posRelative(e) {
    const c = (e.touches && e.touches.length > 0) ? e.touches[0]
        : (e.changedTouches && e.changedTouches.length > 0) ? e.changedTouches[0] : e;
    const imgEl = canvasEl.querySelector('img');
    const rect = (imgEl || canvasEl).getBoundingClientRect();
    return { x: c.clientX - rect.left, y: c.clientY - rect.top, canvasW: rect.width, canvasH: rect.height };
}

let formeActuelle = 'rect';
let cheminLibre = [];
let svgApercu = null;

function choisirForme(forme) {
    formeActuelle = forme;
    document.querySelectorAll('.forme-btn').forEach(b => b.classList.toggle('actif', b.dataset.forme === forme));
}

/* ── Zone sélectionnée : déplacer, redimensionner, supprimer ──
   Toucher une zone la sélectionne (avant : un toucher la supprimait sans
   prévenir). Une zone sélectionnée se déplace en la faisant glisser,
   s'agrandit avec la poignée ↘, et se supprime avec 🗑. */
let zoneSelectionnee = null;
let manipZone = null;

function zoneAuPoint(xPct, yPct) {
    const zones = pageEnCours().zones;
    for (let i = zones.length - 1; i >= 0; i--) {
        const z = zones[i];
        if (xPct >= z.xPct && xPct <= z.xPct + z.wPct && yPct >= z.yPct && yPct <= z.yPct + z.hPct) return i;
    }
    return null;
}

/* ── Palette de couleurs (bouton de la barre d'outils) ── */
function majBoutonCouleur() {
    const pastille = document.getElementById('pastilleCouleur');
    if (!pastille || !supportActif) return;
    const z = zoneSelectionnee !== null && pageEnCours().zones[zoneSelectionnee];
    const hex = z ? (z.couleur || '') : couleurZoneChoisie;
    pastille.classList.toggle('auto', !hex);
    pastille.style.background = hex || '';
}

function basculerPaletteCouleurs(ev) {
    ev.stopPropagation();
    const palette = document.getElementById('paletteCouleurs');
    if (palette.style.display !== 'none') { fermerPaletteCouleurs(); return; }
    dessinerPaletteCouleurs();
    palette.style.display = '';
    // Garde la palette entièrement dans l'écran.
    palette.style.left = '0px';
    const r = palette.getBoundingClientRect();
    const depasse = r.right - (document.documentElement.clientWidth - 8);
    if (depasse > 0) palette.style.left = -depasse + 'px';
}

function fermerPaletteCouleurs() {
    const palette = document.getElementById('paletteCouleurs');
    if (palette) palette.style.display = 'none';
}

function dessinerPaletteCouleurs() {
    const z = zoneSelectionnee !== null && pageEnCours().zones[zoneSelectionnee];
    const actuelle = z ? (z.couleur || '') : couleurZoneChoisie;
    document.getElementById('titrePalette').textContent = z
        ? 'Couleur de la zone ' + (zoneSelectionnee + 1)
        : 'Couleur des prochaines zones';
    const grille = document.getElementById('grillePalette');
    grille.textContent = '';
    [{ nom: 'Automatique (une couleur par zone)', hex: '' }, ...CHOIX_COULEURS_ZONE].forEach(c => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'pastille-choix' + (c.hex ? '' : ' auto') + (c.hex === actuelle ? ' choisie' : '');
        if (c.hex) b.style.background = c.hex;
        b.title = c.nom;
        b.setAttribute('aria-label', c.nom);
        b.addEventListener('click', () => choisirCouleurZone(c.hex));
        grille.appendChild(b);
    });
    const nb = pageEnCours().zones.length;
    document.getElementById('btnCouleurToutes').style.display = nb > 1 ? '' : 'none';
}

function appliquerCouleur(zone, hex) {
    if (hex) zone.couleur = hex; else delete zone.couleur;
}

function choisirCouleurZone(hex) {
    couleurZoneChoisie = hex;
    try { localStorage.setItem(CLE_COULEUR_ZONE, hex); } catch (e) { /* tant pis */ }
    if (zoneSelectionnee !== null && pageEnCours().zones[zoneSelectionnee]) {
        appliquerCouleur(pageEnCours().zones[zoneSelectionnee], hex);
        sauvegarderSupports();
    }
    fermerPaletteCouleurs();
    redessinerZonesEdition();
}

function colorerToutesLesZones() {
    const zones = pageEnCours().zones;
    const z = zoneSelectionnee !== null && zones[zoneSelectionnee];
    const hex = z ? (z.couleur || '') : couleurZoneChoisie;
    zones.forEach(zone => appliquerCouleur(zone, hex));
    sauvegarderSupports();
    fermerPaletteCouleurs();
    redessinerZonesEdition();
}

document.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest && !ev.target.closest('#groupeCouleur')) fermerPaletteCouleurs();
});

function selectionnerZone(idx) {
    zoneSelectionnee = idx;
    redessinerZonesEdition();
}

function pointEnPct(p) {
    return { x: p.x / p.canvasW * 100, y: p.y / p.canvasH * 100 };
}

function debutManipZone(e, type) {
    const z = pageEnCours().zones[zoneSelectionnee];
    manipZone = { type, depart: pointEnPct(posRelative(e)), z0: { xPct: z.xPct, yPct: z.yPct, wPct: z.wPct, hPct: z.hPct }, bouge: false };
}

function suiteManipZone(e) {
    const z = pageEnCours().zones[zoneSelectionnee];
    if (!z) { manipZone = null; return; }
    const p = pointEnPct(posRelative(e));
    const dx = p.x - manipZone.depart.x, dy = p.y - manipZone.depart.y;
    if (Math.abs(dx) + Math.abs(dy) > 0.2) manipZone.bouge = true;
    const z0 = manipZone.z0;
    if (manipZone.type === 'deplacer') {
        z.xPct = Math.max(0, Math.min(100 - z0.wPct, z0.xPct + dx));
        z.yPct = Math.max(0, Math.min(100 - z0.hPct, z0.yPct + dy));
    } else {
        z.wPct = Math.max(1, Math.min(100 - z0.xPct, z0.wPct + dx));
        z.hPct = Math.max(1, Math.min(100 - z0.yPct, z0.hPct + dy));
    }
    redessinerZonesEdition();
}

function finManipZone() {
    if (manipZone && manipZone.bouge) sauvegarderSupports();
    manipZone = null;
}

// Supprime une zone et décale l'état de révision des zones suivantes, pour
// que chaque zone garde sa propre progression (les clés sont "page_zone").
function supprimerZone(idx) {
    const zones = pageEnCours().zones;
    if (idx === null || idx < 0 || idx >= zones.length) return;
    zones.splice(idx, 1);
    const etat = supportActif.etat;
    if (etat) {
        for (let j = idx; j < zones.length; j++) {
            const suivante = etat[pageActuelle + '_' + (j + 1)];
            if (suivante) etat[pageActuelle + '_' + j] = suivante; else delete etat[pageActuelle + '_' + j];
        }
        delete etat[pageActuelle + '_' + zones.length];
    }
    zoneSelectionnee = null;
    redessinerZonesEdition();
    majCompteurZonesEdition();
    sauvegarderSupports();
}

function handleStart(e) {
    if (!canvasEl.querySelector('img')) return;
    if (e.target && e.target.closest && e.target.closest('.rect-label, .btn-suppr-zone')) return;
    if (e.type === 'touchstart') {
        e.preventDefault();
        if (e.touches.length >= 2) {
            // Deuxième doigt posé : ce n'est plus un tracé mais un zoom/déplacement.
            annulerTraceEnCours();
            debutPincement(e);
            return;
        }
        if (pincement) return;
    }
    if (zoneSelectionnee !== null) {
        if (e.target && e.target.closest && e.target.closest('.poignee-redim')) { debutManipZone(e, 'redim'); return; }
        const pp = pointEnPct(posRelative(e));
        if (zoneAuPoint(pp.x, pp.y) === zoneSelectionnee) { debutManipZone(e, 'deplacer'); return; }
    }
    const p = posRelative(e);
    startX = p.x; startY = p.y; drawing = true;

    if (formeActuelle === 'libre') {
        cheminLibre = [{ x: p.x, y: p.y }];
        svgApercu = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svgApercu.classList.add('rect');
        svgApercu.style.position = 'absolute';
        svgApercu.style.left = '0'; svgApercu.style.top = '0';
        svgApercu.style.width = '100%'; svgApercu.style.height = '100%';
        svgApercu.style.pointerEvents = 'none';
        svgApercu.style.border = 'none'; svgApercu.style.background = 'transparent';
        const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        poly.setAttribute('fill', 'rgba(52,152,219,0.2)');
        poly.setAttribute('stroke', couleurZoneChoisie || '#3498db');
        poly.setAttribute('stroke-width', '2');
        svgApercu.appendChild(poly);
        canvasEl.appendChild(svgApercu);
        return;
    }

    currentRect = document.createElement('div');
    currentRect.className = 'rect';
    if (couleurZoneChoisie) currentRect.style.borderColor = couleurZoneChoisie;
    if (formeActuelle === 'ellipse') currentRect.style.borderRadius = '50%';
    currentRect.style.left = startX + 'px';
    currentRect.style.top = startY + 'px';
    canvasEl.appendChild(currentRect);
}

function handleMove(e) {
    if (e.type === 'touchmove' && e.touches.length >= 2) { e.preventDefault(); suitePincement(e); return; }
    if (manipZone) { if (e.type === 'touchmove') e.preventDefault(); suiteManipZone(e); return; }
    if (!drawing) return;
    if (e.type === 'touchmove') e.preventDefault();
    const p = posRelative(e);

    if (formeActuelle === 'libre') {
        if (!svgApercu) return;
        const dernier = cheminLibre[cheminLibre.length - 1];
        const dist = Math.hypot(p.x - dernier.x, p.y - dernier.y);
        if (dist >= 4) cheminLibre.push({ x: p.x, y: p.y });
        svgApercu.querySelector('polygon').setAttribute('points', cheminLibre.map(pt => pt.x + ',' + pt.y).join(' '));
        return;
    }

    if (!currentRect) return;
    const w = p.x - startX, h = p.y - startY;
    currentRect.style.left = (w < 0 ? p.x : startX) + 'px';
    currentRect.style.top = (h < 0 ? p.y : startY) + 'px';
    currentRect.style.width = Math.abs(w) + 'px';
    currentRect.style.height = Math.abs(h) + 'px';
}

function handleEnd(e) {
    if (manipZone) { finManipZone(); return; }
    if (!drawing) { return; }
    drawing = false;
    const p = posRelative(e);

    if (formeActuelle === 'libre') {
        if (svgApercu) { svgApercu.remove(); svgApercu = null; }
        const xs = cheminLibre.map(pt => pt.x), ys = cheminLibre.map(pt => pt.y);
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minY = Math.min(...ys), maxY = Math.max(...ys);
        const largeur = maxX - minX, hauteur = maxY - minY;

        if (largeur <= CLICK_THRESHOLD && hauteur <= CLICK_THRESHOLD) {
            selectionnerZone(zoneAuPoint((p.x / p.canvasW) * 100, (p.y / p.canvasH) * 100));
            cheminLibre = [];
            return;
        }

        const pointsRelatifs = cheminLibre.map(pt => ({
            x: ((pt.x - minX) / largeur) * 100,
            y: ((pt.y - minY) / hauteur) * 100
        }));

        pageEnCours().zones.push(avecCouleurChoisie({
            forme: 'libre',
            xPct: (minX / p.canvasW) * 100,
            yPct: (minY / p.canvasH) * 100,
            wPct: (largeur / p.canvasW) * 100,
            hPct: (hauteur / p.canvasH) * 100,
            points: pointsRelatifs,
            indice: ''
        }));
        cheminLibre = [];
        zoneSelectionnee = null;
        redessinerZonesEdition();
        majCompteurZonesEdition();
        masquerOnboardingZone();
        sauvegarderSupports();
        return;
    }

    if (!currentRect) return;
    const w = p.x - startX, h = p.y - startY;
    const x = w < 0 ? p.x : startX, y = h < 0 ? p.y : startY;
    const width = Math.abs(w), height = Math.abs(h);

    if (width <= CLICK_THRESHOLD && height <= CLICK_THRESHOLD) {
        currentRect.remove(); currentRect = null;
        selectionnerZone(zoneAuPoint((x / p.canvasW) * 100, (y / p.canvasH) * 100));
        return;
    }

    pageEnCours().zones.push(avecCouleurChoisie({
        forme: formeActuelle,
        xPct: (x / p.canvasW) * 100,
        yPct: (y / p.canvasH) * 100,
        wPct: (width / p.canvasW) * 100,
        hPct: (height / p.canvasH) * 100,
        indice: ''
    }));
    currentRect.remove(); currentRect = null;
    zoneSelectionnee = null;
    redessinerZonesEdition();
    majCompteurZonesEdition();
    masquerOnboardingZone();
    sauvegarderSupports();
}

canvasEl.addEventListener('mousedown', handleStart);
canvasEl.addEventListener('mousemove', handleMove);
window.addEventListener('mouseup', handleEnd);
canvasEl.addEventListener('touchstart', handleStart, { passive: false });
canvasEl.addEventListener('touchmove', handleMove, { passive: false });
window.addEventListener('touchend', handleEnd);

window.addEventListener('resize', () => {
    if (vueActuelle === 'edition' && supportActif) redessinerZonesEdition();
});

window.addEventListener('keydown', (e) => {
    if (vueActuelle !== 'edition') return;
    const touche = e.key ? e.key.toLowerCase() : '';
    if ((e.ctrlKey || e.metaKey) && touche === 'z') { e.preventDefault(); effacerDerniereZone(); }
});

function effacerDerniereZone() {
    if (!supportActif || pageEnCours().zones.length === 0) return;
    supprimerZone(pageEnCours().zones.length - 1);
}

function effacerToutesZones() {
    if (!supportActif) return;
    const n = pageEnCours().zones.length;
    if (n > 1 && !confirm('Effacer les ' + n + ' zones de cette page ?')) return;
    if (supportActif.etat) for (let j = 0; j < n; j++) delete supportActif.etat[pageActuelle + '_' + j];
    pageEnCours().zones = [];
    zoneSelectionnee = null;
    redessinerZonesEdition();
    majCompteurZonesEdition();
    sauvegarderSupports();
}

function redessinerZonesEdition() {
    majBoutonCouleur();
    canvasEl.querySelectorAll('.rect').forEach(el => el.remove());
    const imgEl = canvasEl.querySelector('img');
    if (!imgEl) return;
    const rect = imgEl.getBoundingClientRect();
    const rectCanvas = canvasEl.getBoundingClientRect();
    const decalX = rect.left - rectCanvas.left;
    const decalY = rect.top - rectCanvas.top;
    pageEnCours().zones.forEach((z, i) => {
        const left = decalX + z.xPct / 100 * rect.width;
        const top = decalY + z.yPct / 100 * rect.height;
        const largeur = z.wPct / 100 * rect.width;
        const hauteur = z.hPct / 100 * rect.height;

        const couleur = couleurDeZone(z, i);

        const conteneur = document.createElement('div');
        conteneur.className = 'rect';
        conteneur.style.left = left + 'px';
        conteneur.style.top = top + 'px';
        conteneur.style.width = largeur + 'px';
        conteneur.style.height = hauteur + 'px';
        conteneur.style.borderColor = couleur.bord;
        conteneur.style.background = couleur.fond;

        if (z.forme === 'libre' && z.points) {
            conteneur.style.border = 'none';
            conteneur.style.background = 'transparent';
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            svg.setAttribute('viewBox', '0 0 100 100');
            svg.setAttribute('preserveAspectRatio', 'none');
            svg.style.width = '100%';
            svg.style.height = '100%';
            svg.style.display = 'block';
            const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
            poly.setAttribute('points', z.points.map(p => p.x + ',' + p.y).join(' '));
            poly.setAttribute('fill', couleur.fond.replace('0.06', '0.2'));
            poly.setAttribute('stroke', couleur.bord);
            poly.setAttribute('stroke-width', '2');
            poly.setAttribute('vector-effect', 'non-scaling-stroke');
            svg.appendChild(poly);
            conteneur.appendChild(svg);
        } else if (z.forme === 'ellipse') {
            conteneur.style.borderRadius = '50%';
        }

        const label = document.createElement('span');
        label.className = 'rect-label' + (z.indice ? ' a-un-indice' : '');
        label.textContent = i + 1;
        label.style.background = couleur.bord;
        label.style.color = '#fff';
        label.style.borderColor = couleur.bord;
        label.addEventListener('click', (ev) => {
            ev.stopPropagation();
            ouvrirBulleIndice(label, i);
        });
        conteneur.appendChild(label);

        if (i === zoneSelectionnee) {
            conteneur.classList.add('selectionnee');
            const poignee = document.createElement('span');
            poignee.className = 'poignee-redim';
            poignee.title = 'Agrandir ou réduire';
            conteneur.appendChild(poignee);
            const suppr = document.createElement('button');
            suppr.type = 'button';
            suppr.className = 'btn-suppr-zone';
            suppr.title = 'Supprimer cette zone';
            suppr.textContent = '🗑';
            suppr.addEventListener('click', (ev) => { ev.stopPropagation(); supprimerZone(i); });
            suppr.addEventListener('touchstart', (ev) => ev.stopPropagation(), { passive: true });
            suppr.addEventListener('mousedown', (ev) => ev.stopPropagation());
            conteneur.appendChild(suppr);
        }
        canvasEl.appendChild(conteneur);
    });
}

function majCompteurZonesEdition() {
    if (!supportActif) return;
    const n = pageEnCours().zones.length;
    document.getElementById('compteurZonesEdition').textContent = n + ' zone' + (n === 1 ? '' : 's');
    const btnRev = document.getElementById('btnReviserMaintenant');
    if (btnRev) btnRev.style.display = n > 0 ? '' : 'none';
}

function echapperHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/* Feuille d'édition d'indice — fixée en bas d'écran, toujours au-dessus du
   clavier (comme les panneaux natifs iOS), sans aucun calcul de position. */
let indiceZoneIdxActuelle = null;

function ouvrirBulleIndice(labelEl, idxZone) {
    const z = pageEnCours().zones[idxZone];
    indiceZoneIdxActuelle = idxZone;

    document.getElementById('feuilleIndiceTitre').textContent = '💡 Indice — zone ' + (idxZone + 1);
    const champ = document.getElementById('feuilleIndiceChamp');
    champ.value = z.indice || '';

    const feuille = document.getElementById('feuilleIndiceZone');
    const boite = feuille.querySelector('.feuille-indice-boite');
    feuille.style.display = 'flex';
    // Relance l'animation de montée à chaque ouverture.
    boite.style.animation = 'none';
    void boite.offsetWidth;
    boite.style.animation = '';

    champ.focus();
}

function fermerBulleIndice() {
    arreterDicteeEnCours();
    document.getElementById('feuilleIndiceZone').style.display = 'none';
    indiceZoneIdxActuelle = null;
}

// Tap sur le fond semi-transparent : ferme sans enregistrer.
function fermerFeuilleIndiceZoneSiExterieur(ev) {
    if (ev.target.id === 'feuilleIndiceZone') fermerBulleIndice();
}

function validerFeuilleIndiceZone() {
    if (indiceZoneIdxActuelle === null) return;
    pageEnCours().zones[indiceZoneIdxActuelle].indice = document.getElementById('feuilleIndiceChamp').value.trim();
    sauvegarderSupports();
    redessinerZonesEdition();
    fermerBulleIndice();
}

function effacerFeuilleIndiceZone() {
    document.getElementById('feuilleIndiceChamp').value = '';
    validerFeuilleIndiceZone();
}

/* ── Feuille "mon indice personnel" pendant la révision d'une zone masquée ── */
let zoneIndicePersoCleActuelle = null;
let zoneIndicePersoRecorder = null;
let zoneIndicePersoChunks = [];
let zoneIndicePersoEnCours = false;

function ouvrirFeuilleIndicePerso(cle, indiceOfficiel) {
    zoneIndicePersoCleActuelle = cle;
    if (!etatRevision[cle]) etatRevision[cle] = { box: 1, nextDue: todayStr() };
    const e = etatRevision[cle];

    const blocProf = document.getElementById('feuilleIndicePersoProf');
    if (indiceOfficiel) {
        blocProf.textContent = '💡 ' + indiceOfficiel;
        blocProf.style.display = '';
    } else {
        blocProf.style.display = 'none';
    }

    document.getElementById('feuilleIndicePersoChamp').value = e.indicePerso || '';
    majFeuilleIndicePersoAudioUI(e.indicePersoAudio && e.indicePersoAudio.length > 100 ? e.indicePersoAudio : null);

    const feuille = document.getElementById('feuilleIndicePerso');
    const boite = feuille.querySelector('.feuille-indice-boite');
    feuille.style.display = 'flex';
    boite.style.animation = 'none';
    void boite.offsetWidth;
    boite.style.animation = '';
}

function fermerFeuilleIndicePerso() {
    arreterDicteeEnCours();
    if (zoneIndicePersoEnCours && zoneIndicePersoRecorder && zoneIndicePersoRecorder.state === 'recording') {
        zoneIndicePersoRecorder.stop();
    }
    document.getElementById('feuilleIndicePerso').style.display = 'none';
    zoneIndicePersoCleActuelle = null;
    document.querySelectorAll('#conteneurImage .masque.indice-visible').forEach(remplirBulleIndiceZone);
    actualiserAffichageRevision();
}

function fermerFeuilleIndicePersoSiExterieur(ev) {
    if (ev.target.id === 'feuilleIndicePerso') fermerFeuilleIndicePerso();
}

function effacerFeuilleIndicePerso() {
    document.getElementById('feuilleIndicePersoChamp').value = '';
    if (zoneIndicePersoCleActuelle && etatRevision[zoneIndicePersoCleActuelle]) {
        etatRevision[zoneIndicePersoCleActuelle].indicePerso = '';
        sauvegarderSupportsDifferee();
    }
}

// Sauvegarde au fil de la frappe (même mécanisme que les autres champs texte).
document.getElementById('feuilleIndicePersoChamp').addEventListener('input', function () {
    if (!zoneIndicePersoCleActuelle || !etatRevision[zoneIndicePersoCleActuelle]) return;
    etatRevision[zoneIndicePersoCleActuelle].indicePerso = this.value;
    sauvegarderSupportsDifferee();
});

function toggleEnrIndicePersoZone() {
    if (zoneIndicePersoEnCours) {
        if (zoneIndicePersoRecorder && zoneIndicePersoRecorder.state === 'recording') zoneIndicePersoRecorder.stop();
        return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert("L'enregistrement audio n'est pas disponible sur cet appareil.");
        return;
    }
    const cle = zoneIndicePersoCleActuelle;
    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
        zoneIndicePersoChunks = [];
        const options = MediaRecorder.isTypeSupported('audio/mp4') ? { mimeType: 'audio/mp4' } :
                        MediaRecorder.isTypeSupported('audio/webm') ? { mimeType: 'audio/webm' } : {};
        zoneIndicePersoRecorder = new MediaRecorder(stream, options);
        zoneIndicePersoRecorder.ondataavailable = e => { if (e.data.size > 0) zoneIndicePersoChunks.push(e.data); };
        zoneIndicePersoRecorder.onstop = () => {
            stream.getTracks().forEach(t => t.stop());
            const blob = new Blob(zoneIndicePersoChunks, { type: zoneIndicePersoRecorder.mimeType });
            const reader = new FileReader();
            reader.onload = (ev) => {
                if (cle && etatRevision[cle]) {
                    etatRevision[cle].indicePersoAudio = ev.target.result;
                    sauvegarderSupports();
                }
                majFeuilleIndicePersoAudioUI(ev.target.result);
            };
            reader.readAsDataURL(blob);
            zoneIndicePersoEnCours = false;
            majBoutonEnrZone(false);
        };
        zoneIndicePersoRecorder.start();
        zoneIndicePersoEnCours = true;
        majBoutonEnrZone(true);
    }).catch(() => alert("Impossible d'accéder au microphone."));
}

function majBoutonEnrZone(enCours) {
    const btn = document.getElementById('feuilleIndicePersoBtnEnr');
    if (!btn) return;
    btn.textContent = enCours ? '⏹ Arrêter' : '🎙️ Enregistrer ma voix';
    btn.classList.toggle('enregistrement', enCours);
}

function majFeuilleIndicePersoAudioUI(src) {
    const lecteur = document.getElementById('feuilleIndicePersoLecteur');
    const btnSuppr = document.getElementById('feuilleIndicePersoBtnSuppAudio');
    if (src) {
        lecteur.src = src;
        lecteur.style.display = '';
        btnSuppr.style.display = '';
    } else {
        lecteur.src = '';
        lecteur.style.display = 'none';
        btnSuppr.style.display = 'none';
    }
}

function supprimerFeuilleIndicePersoAudio() {
    if (zoneIndicePersoCleActuelle && etatRevision[zoneIndicePersoCleActuelle]) {
        delete etatRevision[zoneIndicePersoCleActuelle].indicePersoAudio;
        sauvegarderSupports();
    }
    majFeuilleIndicePersoAudioUI(null);
}

/* ---------------- Révision (Leitner) — agrégée sur toutes les pages d'un support image ---------------- */

function localeDateStr(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const j = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${j}`;
}
function todayStr() { return localeDateStr(new Date()); }
function addDays(s, n) { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return localeDateStr(d); }
function estDue(cle) { return etatRevision[cle].nextDue <= todayStr(); }

function initEtatRevisionImage() {
    etatRevision = supportActif.etat || (supportActif.etat = {});
    supportActif.pages.forEach((page, pi) => {
        page.zones.forEach((z, zi) => {
            const cle = pi + '_' + zi;
            if (!etatRevision[cle]) etatRevision[cle] = { box: 1, nextDue: todayStr(), indicePerso: '' };
            if (etatRevision[cle].indicePerso === undefined) etatRevision[cle].indicePerso = '';
        });
    });
    sauvegarderSupports();
}

function construireVueRevision() {
    initEtatRevisionImage();

    const mode = supportActif.mode || 'simple';
    document.body.classList.toggle('mode-simple', mode === 'simple');
    const segmenteBtns = document.querySelectorAll('#segmente .mode-btn');
    segmenteBtns.forEach(b => b.classList.toggle('actif', b.dataset.mode === mode));
    const segmenteThumb = document.querySelector('#segmente .thumb');
    if (segmenteThumb) segmenteThumb.classList.toggle('pos-1', mode === 'complet');
    document.body.classList.remove('filtre-actif');
    const btnFiltre = document.getElementById('btnFiltre');
    if (btnFiltre) btnFiltre.textContent = '📅 Zones dues';

    chargerPageRevision();
}

function pagePrecedenteRevision() {
    if (pageActuelle > 0) { pageActuelle--; chargerPageRevision(); }
}
function pageSuivanteRevision() {
    if (pageActuelle < supportActif.pages.length - 1) { pageActuelle++; chargerPageRevision(); }
}

function chargerPageRevision() {
    try {
    const page = supportActif.pages[pageActuelle];
    const conteneur = document.getElementById('conteneurImage');
    conteneur.innerHTML = '';
    const img = document.createElement('img');
    img.src = page.image;
    img.style.display = 'block';
    img.style.maxWidth = '100%';
    if (!page.image) {
        conteneur.innerHTML = '<div style="padding:40px;color:#999;text-align:center;">⚠️ Image absente — essaie de réimporter cette fiche.</div>';
        majNavigateurPages('revision');
        return;
    }
    conteneur.appendChild(img);

    page.zones.forEach((z, i) => {
        const cle = pageActuelle + '_' + i;
        const masque = document.createElement('div');
        masque.className = 'masque';
        masque.dataset.cle = cle;
        masque.style.left = z.xPct + '%';
        masque.style.top = z.yPct + '%';
        masque.style.width = z.wPct + '%';
        masque.style.height = z.hPct + '%';
        masque.addEventListener('click', () => toggleRevele(masque));

        const couleur = couleurDeZone(z, i);

        const fond = document.createElement('div');
        fond.className = 'fond';
        fond.style.background = '#fff';
        fond.style.borderColor = couleur.bord;
        fond.style.borderWidth = '2.5px';
        if (z.forme === 'ellipse') {
            fond.style.borderRadius = '50%';
        } else if (z.forme === 'libre' && z.points) {
            fond.style.clipPath = 'polygon(' + z.points.map(p => p.x + '% ' + p.y + '%').join(',') + ')';
            fond.style.borderRadius = '0';
            // La découpe masque la bordure : on redessine le contour en couleur.
            const ns = 'http://www.w3.org/2000/svg';
            const svg = document.createElementNS(ns, 'svg');
            svg.setAttribute('viewBox', '0 0 100 100');
            svg.setAttribute('preserveAspectRatio', 'none');
            svg.setAttribute('class', 'contour-libre');
            const poly = document.createElementNS(ns, 'polygon');
            poly.setAttribute('points', z.points.map(p => p.x + ',' + p.y).join(' '));
            poly.setAttribute('fill', 'none');
            poly.setAttribute('stroke', couleur.bord);
            poly.setAttribute('stroke-width', '5');
            poly.setAttribute('vector-effect', 'non-scaling-stroke');
            svg.appendChild(poly);
            fond.appendChild(svg);
        }
        masque.appendChild(fond);

        const indiceBtn = document.createElement('div');
        indiceBtn.className = 'indice-btn';
        indiceBtn.textContent = '💡';
        indiceBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            basculerBulleIndiceZone(masque);
        });
        masque.appendChild(indiceBtn);

        // Bulle d'indice affichée sur le document, du côté opposé aux boutons
        // ✓ 〜 ✗ pour ne pas les recouvrir une fois la zone révélée.
        const boutonsDessous = z.yPct < 12;
        const bulle = document.createElement('div');
        bulle.className = 'bulle-indice-zone' + (boutonsDessous ? ' au-dessus' : '') + (z.xPct > 55 ? ' a-droite' : '');
        bulle.addEventListener('click', (ev) => ev.stopPropagation());
        masque.appendChild(bulle);

        const declare = document.createElement('div');
        declare.className = 'declare' + (boutonsDessous ? ' dessous' : '');
        declare.addEventListener('click', (ev) => ev.stopPropagation());
        const btnOk = document.createElement('button');
        btnOk.className = 'btn-ok';
        btnOk.textContent = '✓';
        btnOk.addEventListener('click', (ev) => { ev.stopPropagation(); declarer(masque, 'oui'); });
        const btnMoyen = document.createElement('button');
        btnMoyen.className = 'btn-moyen';
        btnMoyen.textContent = '〜';
        btnMoyen.style.cssText = 'background:#FF9500;color:#fff;';
        btnMoyen.addEventListener('click', (ev) => { ev.stopPropagation(); declarer(masque, 'moyen'); });
        const btnNon = document.createElement('button');
        btnNon.className = 'btn-non';
        btnNon.textContent = '✗';
        btnNon.addEventListener('click', (ev) => { ev.stopPropagation(); declarer(masque, 'non'); });
        declare.appendChild(btnOk);
        declare.appendChild(btnMoyen);
        declare.appendChild(btnNon);
        masque.appendChild(declare);

        conteneur.appendChild(masque);
    });

    majNavigateurPages('revision');
    actualiserAffichageRevision();
    } catch(e) {
        console.error('Erreur révision image:', e.message);
    }
}

function toggleRevele(masque) { masque.classList.toggle('revele'); }

// Affiche (ou cache) l'indice de la zone directement sur le document. La bulle
// reste visible quand la zone est révélée, et disparaît à l'auto-évaluation.
function basculerBulleIndiceZone(masque) {
    const dejaVisible = masque.classList.contains('indice-visible');
    document.querySelectorAll('#conteneurImage .masque.indice-visible').forEach(m => m.classList.remove('indice-visible'));
    if (dejaVisible) return;
    remplirBulleIndiceZone(masque);
    masque.classList.add('indice-visible');
}

function remplirBulleIndiceZone(masque) {
    const bulle = masque.querySelector('.bulle-indice-zone');
    if (!bulle) return;
    const cle = masque.dataset.cle;
    const z = pageEnCours() && pageEnCours().zones[parseInt(cle.split('_')[1], 10)];
    const e = etatRevision[cle] || {};
    const audioPerso = e.indicePersoAudio && e.indicePersoAudio.length > 100 ? e.indicePersoAudio : null;
    bulle.textContent = '';

    const ajouterLigne = (texte, classe) => {
        const ligne = document.createElement('div');
        ligne.className = 'bulle-indice-ligne' + (classe ? ' ' + classe : '');
        ligne.textContent = texte;
        bulle.appendChild(ligne);
    };
    if (z && z.indice) ajouterLigne('💡 ' + z.indice);
    if (e.indicePerso) ajouterLigne('✏️ ' + e.indicePerso, 'perso');
    if (!(z && z.indice) && !e.indicePerso && !audioPerso) {
        const vide = document.createElement('div');
        vide.className = 'bulle-indice-vide';
        vide.textContent = 'Pas d\'indice pour cette zone.';
        bulle.appendChild(vide);
    }

    const actions = document.createElement('div');
    actions.className = 'bulle-indice-actions';
    if (audioPerso) {
        const btnEcouter = document.createElement('button');
        btnEcouter.type = 'button';
        btnEcouter.textContent = '🔊 Écouter';
        btnEcouter.addEventListener('click', (ev) => { ev.stopPropagation(); jouerAudioFlash(audioPerso); });
        actions.appendChild(btnEcouter);
    }
    const btnModifier = document.createElement('button');
    btnModifier.type = 'button';
    btnModifier.textContent = e.indicePerso || audioPerso ? '✏️ Mon indice' : '✏️ Ajouter le mien';
    btnModifier.addEventListener('click', (ev) => { ev.stopPropagation(); ouvrirFeuilleIndicePerso(cle, z && z.indice); });
    actions.appendChild(btnModifier);
    bulle.appendChild(actions);
}

function afficherToastMsg(msg, duree) {
    const toast = document.getElementById('toast');
    const toastMsg = document.getElementById('toastMsg');
    if (!toast || !toastMsg) return;
    toastMsg.textContent = msg;
    // La feuille de style ne connaît que la classe "show" (l'ancienne classe
    // "visible" laissait ces messages invisibles).
    const score = document.getElementById('toastScore');
    if (score) score.textContent = '';
    toast.classList.remove('bonne', 'mauvaise', 'moyenne');
    toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), duree || 3000);
}

function afficherToast(bon, total) {
    const bonnes = document.querySelectorAll('#conteneurImage .masque.correcte').length;
    const mauvaises = document.querySelectorAll('#conteneurImage .masque.incorrecte').length;
    const toast = document.getElementById('toast');
    document.getElementById('toastMsg').textContent = bon ? '✅ Bonne réponse !' : '❌ À revoir !';
    document.getElementById('toastScore').textContent = bonnes + ' ✅  /  ' + mauvaises + ' ❌  (sur ' + total + ')';
    toast.classList.remove('bonne', 'mauvaise');
    toast.classList.add(bon ? 'bonne' : 'mauvaise');
    toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 1500);
}

function declarer(masque, resultat) {
    const bon = resultat === 'oui' || resultat === true;
    const moyen = resultat === 'moyen';
    masque.classList.remove('correcte', 'incorrecte', 'moyenne', 'indice-visible');
    masque.classList.add(bon ? 'correcte' : moyen ? 'moyenne' : 'incorrecte');
    const cle = masque.dataset.cle;
    majEchecsConsecutifs(etatRevision[cle], bon || moyen);
    majDifficultesConsecutives(etatRevision[cle], bon);
    const qualiteZone = bon ? 5 : moyen ? 4 : 0;
    appliquerSM2(etatRevision[cle], qualiteZone);
    sauvegarderSupports();
    majCompteurRevision();
    haptic(bon ? 'success' : moyen ? 'light' : 'error');
    afficherToast(bon, document.querySelectorAll('#conteneurImage .masque').length);
    actualiserAffichageRevision();

    const e = etatRevision[cle];
    const z = pageEnCours().zones[parseInt(cle.split('_')[1], 10)];
    const aUnIndice = !!(z && z.indice) || !!e.indicePerso || !!(e.indicePersoAudio && e.indicePersoAudio.length > 100);
    const cleSession = supportActif.id + ':' + cle;
    if (doitProposerIndice(e, aUnIndice, cleSession)) proposerIndiceZone(masque, cleSession);
}

// Propose, dans la bulle collée à la zone, d'écrire un indice personnel.
function proposerIndiceZone(masque, cleSession) {
    const bulle = masque.querySelector('.bulle-indice-zone');
    if (!bulle) return;
    const cle = masque.dataset.cle;
    bulle.textContent = '';
    const texte = document.createElement('div');
    texte.className = 'bulle-indice-ligne';
    texte.textContent = '💡 Cette zone te résiste. Écris-toi un indice pour la prochaine fois ?';
    bulle.appendChild(texte);
    const actions = document.createElement('div');
    actions.className = 'bulle-indice-actions';
    const btnPlusTard = document.createElement('button');
    btnPlusTard.type = 'button';
    btnPlusTard.textContent = 'Plus tard';
    btnPlusTard.addEventListener('click', (ev) => {
        ev.stopPropagation();
        indicesReportesSession.add(cleSession);
        masque.classList.remove('indice-visible');
    });
    const btnEcrire = document.createElement('button');
    btnEcrire.type = 'button';
    btnEcrire.textContent = '✏️ Écrire un indice';
    btnEcrire.addEventListener('click', (ev) => {
        ev.stopPropagation();
        masque.classList.remove('indice-visible');
        const z = pageEnCours().zones[parseInt(cle.split('_')[1], 10)];
        ouvrirFeuilleIndicePerso(cle, z && z.indice);
    });
    actions.appendChild(btnPlusTard);
    actions.appendChild(btnEcrire);
    bulle.appendChild(actions);
    document.querySelectorAll('#conteneurImage .masque.indice-visible').forEach(m => m.classList.remove('indice-visible'));
    masque.classList.add('indice-visible');
}

function actualiserAffichageRevision() {
    document.querySelectorAll('#conteneurImage .masque').forEach(m => {
        const cle = m.dataset.cle;
        const e = etatRevision[cle];
        if (!e) return;
        m.classList.toggle('due', estDue(cle));
        m.classList.toggle('difficile', !!e.difficile);

        // ✓ sur le bouton 💡 si la zone est maîtrisée (boîte 4 ou 5)
        const btnIndice = m.querySelector('.indice-btn, button[title]');
        if (btnIndice) {
            const maitrisee = e.box >= 4;
            btnIndice.textContent = maitrisee ? '💡✓' : '💡';
            btnIndice.style.opacity = maitrisee ? '0.6' : '1';
            // Couleur différente dès qu'un indice existe (officiel, personnel ou audio),
            // pour repérer d'un coup d'œil les zones qui en ont un sans avoir à taper dessus.
            const idxZone = parseInt(cle.split('_')[1], 10);
            const z = pageEnCours() && pageEnCours().zones[idxZone];
            const aUnIndice = !!(z && z.indice) || !!e.indicePerso || !!(e.indicePersoAudio && e.indicePersoAudio.length > 100);
            btnIndice.classList.toggle('a-un-indice', aUnIndice);
        }
    });
    majCompteurRevision();
    actualiserResumeBoites();
}

function htmlStatsVisuelles(counts, total, duesTotal, unite) {
    const aretravailler = (counts[0] || 0) + (counts[1] || 0);
    const enCours = counts[2] || 0;
    const maitrise = (counts[3] || 0) + (counts[4] || 0);
    const pctM = total ? Math.round(maitrise / total * 100) : 0;
    const pctC = total ? Math.round(enCours / total * 100) : 0;
    const pctR = total ? 100 - pctM - pctC : 0;
    return '<div class="stats-visuelles">'
        + '<div class="stats-barre">'
        + (pctM > 0 ? '<div class="stats-seg stats-maitrise" style="width:' + pctM + '%"></div>' : '')
        + (pctC > 0 ? '<div class="stats-seg stats-encours" style="width:' + pctC + '%"></div>' : '')
        + (pctR > 0 ? '<div class="stats-seg stats-retravailler" style="width:' + pctR + '%"></div>' : '')
        + '</div>'
        + '<div class="stats-legende">'
        + '<span class="stats-item"><span class="stats-puce stats-maitrise"></span> Maîtrisé ' + maitrise + '/' + total + '</span>'
        + '<span class="stats-item"><span class="stats-puce stats-encours"></span> En cours ' + enCours + '</span>'
        + '<span class="stats-item"><span class="stats-puce stats-retravailler"></span> À retravailler ' + aretravailler + '</span>'
        + '</div>'
        + (duesTotal > 0
            ? '<div class="stats-due">📅 ' + duesTotal + ' ' + unite + ' à réviser aujourd\'hui</div>'
            : '<div class="stats-due" style="color:#34C759;">✅ Rien à réviser aujourd\'hui !</div>')
        + '</div>';
}

function actualiserResumeBoitesImage() {
    const counts = [0, 0, 0, 0, 0];
    let total = 0, duesTotal = 0;
    if (!supportActif || !supportActif.pages) return;
    supportActif.pages.forEach((page, pi) => {
        page.zones.forEach((z, zi) => {
            const cle = pi + '_' + zi;
            const e = etatRevision && etatRevision[cle];
            if (!e) return;
            const b = Math.max(1, Math.min(5, e.box || 1));
            counts[b - 1]++;
            total++;
            if (estDue(cle)) duesTotal++;
        });
    });
    const el = document.getElementById('resumeBoites');
    if (el) el.innerHTML = htmlStatsVisuelles(counts, total, duesTotal, 'zone(s)');
}

function actualiserResumeBoites() { actualiserResumeBoitesImage(); }

function majCompteurRevision() {
    const total = document.querySelectorAll('#conteneurImage .masque').length;
    const bonnes = document.querySelectorAll('#conteneurImage .masque.correcte').length;
    const mauvaises = document.querySelectorAll('#conteneurImage .masque.incorrecte').length;
    const fragiles = document.querySelectorAll('#conteneurImage .masque.moyenne').length;
    const suffixe = supportActif.pages.length > 1 ? ' zones, cette page)' : ' zones, cette session)';
    const el = document.getElementById('compteurRevision');
    if (!el) return;
    let txt = '✅ ' + bonnes + '   ❌ ' + mauvaises;
    if (fragiles > 0) txt += '   <span style="color:#FF9500;font-weight:600;">〜 ' + fragiles + ' fragile' + (fragiles > 1 ? 's' : '') + '</span>';
    txt += '   (sur ' + total + suffixe;
    el.innerHTML = txt;

    // Écran de fin de page : toutes les zones de cette page ont été évaluées
    const finPage = document.getElementById('finPageRevision');
    if (finPage) {
        const toutesEvaluees = total > 0 && (bonnes + mauvaises + fragiles) === total;
        finPage.style.display = toutesEvaluees ? '' : 'none';
        const btnSuivante = document.getElementById('btnPageSuivanteFin');
        if (btnSuivante) {
            const aUnePageSuivante = supportActif.pages.length > 1 && pageActuelle < supportActif.pages.length - 1;
            btnSuivante.style.display = aUnePageSuivante ? '' : 'none';
        }
    }
}

function remasquerToutRevision() {
    document.querySelectorAll('#conteneurImage .masque').forEach(m => {
        m.classList.remove('revele', 'correcte', 'incorrecte', 'moyenne', 'indice-visible');
    });
    majCompteurRevision();
    actualiserAffichageRevision();
}

function basculerFiltre() {
    document.body.classList.toggle('filtre-actif');
    const actif = document.body.classList.contains('filtre-actif');
    document.getElementById('btnFiltre').textContent = actif ? '👀 Tout afficher' : '📅 Zones à réviser';
}

function reinitialiserProgression() {
    if (!confirm('Effacer toute ta progression sur cette fiche (y compris tes indices personnels) ? Cette action est irréversible.')) return;
    supportActif.etat = {};
    supportActif.pages.forEach((page, pi) => {
        page.zones.forEach((z, zi) => {
            supportActif.etat[pi + '_' + zi] = { box: 1, nextDue: todayStr(), indicePerso: '' };
        });
    });
    etatRevision = supportActif.etat;
    sauvegarderSupports();
    document.querySelectorAll('#conteneurImage .masque').forEach(m => {
        m.classList.remove('revele', 'correcte', 'incorrecte', 'indice-actif');
        const inp = m.querySelector('.indice-perso-input');
        if (inp) inp.value = '';
    });
    actualiserAffichageRevision();
}

function changerMode(mode) {
    supportActif.mode = mode;
    document.body.classList.toggle('mode-simple', mode === 'simple');
    document.querySelectorAll('#segmente .mode-btn').forEach(b => b.classList.toggle('actif', b.dataset.mode === mode));
    const thumb = document.querySelector('#segmente .thumb');
    if (thumb) thumb.classList.toggle('pos-1', mode === 'complet');
    if (mode === 'simple') {
        document.body.classList.remove('filtre-actif');
        const btnFiltre = document.getElementById('btnFiltre');
        if (btnFiltre) btnFiltre.textContent = '📅 Zones à réviser';
    }
    sauvegarderSupports();
}

/* ── Utilitaire : compression image ── */
function compresserImageFichier(file, maxW, qualite, callback) {
    const reader = new FileReader();
    reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
            let w = img.naturalWidth, h = img.naturalHeight;
            if (w > maxW) { h = Math.round(h * maxW / w); w = maxW; }
            const canvas = document.createElement('canvas');
            canvas.width = w; canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);
            callback(canvas.toDataURL('image/jpeg', qualite));
        };
        img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
}

/* ── Enregistrement audio par champ ── */
let mediaRecorder = null;
let audioChunks = [];
let enregistrementEnCours = { idx: null, champ: null };

function demarrerEnregistrement(idx, champ, btnEl) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert("L'enregistrement audio n'est pas disponible sur cet appareil ou navigateur.");
        return;
    }
    if (mediaRecorder && mediaRecorder.state === 'recording') {
        arreterEnregistrement();
        return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
        audioChunks = [];
        const options = MediaRecorder.isTypeSupported('audio/mp4') ? { mimeType: 'audio/mp4' } :
                        MediaRecorder.isTypeSupported('audio/webm') ? { mimeType: 'audio/webm' } : {};
        mediaRecorder = new MediaRecorder(stream, options);
        mediaRecorder.ondataavailable = e => { if (e.data.size > 0) audioChunks.push(e.data); };
        mediaRecorder.onstop = () => {
            const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType });
            stream.getTracks().forEach(t => t.stop());
            const reader = new FileReader();
            reader.onload = ev => {
                const cle = champ + 'Audio'; // questionAudio, reponseAudio, exempleAudio, indiceAudio
                supportActif.cartes[enregistrementEnCours.idx][cle] = ev.target.result;
                sauvegarderSupports();
                chargerEditionTexte();
            };
            reader.readAsDataURL(blob);
        };
        enregistrementEnCours = { idx, champ };
        mediaRecorder.start();
        if (btnEl) { btnEl.textContent = '⏹ Stop'; btnEl.classList.add('enregistrement'); }
    }).catch(() => alert("Impossible d'accéder au microphone."));
}

function arreterEnregistrement() {
    if (mediaRecorder && mediaRecorder.state === 'recording') mediaRecorder.stop();
}

function supprimerAudio(idx, champ) {
    delete supportActif.cartes[idx][champ + 'Audio'];
    sauvegarderSupports();
    chargerEditionTexte();
}

/* ---------------- Formules mathématiques (KaTeX, chargé à la demande) ----------------
   Une formule s'écrit entre dollars dans n'importe quel champ de carte :
   "$\frac{1}{2}$" (dans le texte) ou "$$...$$" (formule centrée sur sa ligne).
   Un "\$" donne un dollar ordinaire. KaTeX (~270 Ko) n'est chargé que quand
   une carte contient réellement une formule, puis gardé en cache pour
   fonctionner hors ligne (voir service-worker.js). */
let katexPromesse = null;
let katexCssAjoute = false;
let jetonRendu = 0;

function chargerKatex() {
    if (window.katex) return Promise.resolve(true);
    if (katexPromesse) return katexPromesse;
    if (!katexCssAjoute) {
        katexCssAjoute = true;
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = 'vendor/katex/katex.min.css';
        document.head.appendChild(css);
    }
    katexPromesse = new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = 'vendor/katex/katex.min.js';
        s.onload = () => resolve(!!window.katex);
        // Hors ligne et jamais chargé : on garde le texte brut, et on
        // retentera au prochain affichage.
        s.onerror = () => { katexPromesse = null; resolve(false); };
        document.head.appendChild(s);
    });
    return katexPromesse;
}

// Découpe un texte en morceaux { type: 'txt' | 'math' | 'disp', v }.
function decouperFormules(texte) {
    const segs = [];
    let buf = '';
    const n = texte.length;
    let i = 0;
    const pousser = () => { if (buf) { segs.push({ type: 'txt', v: buf }); buf = ''; } };
    while (i < n) {
        const ch = texte[i];
        if (ch === '\\' && texte[i + 1] === '$') { buf += '$'; i += 2; continue; }
        if (ch === '$') {
            const delim = texte[i + 1] === '$' ? '$$' : '$';
            let j = i + delim.length;
            let fin = -1;
            while (j < n) {
                if (texte[j] === '\\') { j += 2; continue; }
                if (texte.startsWith(delim, j)) { fin = j; break; }
                j++;
            }
            const contenu = fin > -1 ? texte.slice(i + delim.length, fin) : '';
            if (fin > -1 && contenu.trim() !== '') {
                pousser();
                segs.push({ type: delim === '$$' ? 'disp' : 'math', v: contenu, i0: i, i1: fin + delim.length });
                i = fin + delim.length;
                continue;
            }
        }
        buf += ch;
        i++;
    }
    pousser();
    return segs;
}

function contientFormule(texte) {
    return typeof texte === 'string' && texte.indexOf('$') !== -1
        && decouperFormules(texte).some(s => s.type !== 'txt');
}

// Écrit `texte` dans `el` : texte brut s'il n'y a pas de formule, sinon
// formules rendues par KaTeX. Le texte brut s'affiche aussitôt ; le rendu
// remplace l'affichage dès que KaTeX est prêt (sauf si l'élément a été
// réutilisé entre-temps, d'où le jeton).
function ecrireTexteRiche(el, texte) {
    texte = texte || '';
    const jeton = String(++jetonRendu);
    el.dataset.rendu = jeton;
    if (!contientFormule(texte)) {
        el.textContent = texte.replace(/\\\$/g, '$');
        return;
    }
    el.textContent = texte;
    const segs = decouperFormules(texte);
    chargerKatex().then(ok => {
        if (!ok || el.dataset.rendu !== jeton) return;
        const frag = document.createDocumentFragment();
        segs.forEach(s => {
            if (s.type === 'txt') { frag.appendChild(document.createTextNode(s.v)); return; }
            const conteneur = document.createElement(s.type === 'disp' ? 'div' : 'span');
            try {
                conteneur.innerHTML = window.katex.renderToString(s.v, {
                    throwOnError: false,
                    displayMode: s.type === 'disp'
                });
            } catch (e) {
                conteneur.textContent = (s.type === 'disp' ? '$$' : '$') + s.v + (s.type === 'disp' ? '$$' : '$');
            }
            frag.appendChild(conteneur);
        });
        el.textContent = '';
        el.appendChild(frag);
    });
}

/* ── Recalage des progressions quand les cartes bougent ──
   La progression d'une flashcard est rangée par POSITION ("3", et "3_inv" pour
   le sens inversé). Insérer ou supprimer une carte au milieu de la liste
   décale donc toutes les suivantes : sans recalage, chacune hériterait de la
   progression de sa voisine. `correspondance(ancienIndex)` renvoie le nouvel
   index, ou null si la carte disparaît. */
function recalerEtatCartes(support, correspondance) {
    if (!support.etat) support.etat = {};
    const ancien = support.etat;
    const nouveau = {};
    Object.keys(ancien).forEach(cle => {
        const m = /^(\d+)(_inv)?$/.exec(cle);
        if (!m) { nouveau[cle] = ancien[cle]; return; }
        const ni = correspondance(parseInt(m[1], 10));
        if (ni === null) return;
        nouveau[ni + (m[2] || '')] = ancien[cle];
    });
    // Sur place : d'autres variables (etatRevisionTexte...) pointent vers cet objet.
    Object.keys(ancien).forEach(cle => { delete ancien[cle]; });
    Object.assign(ancien, nouveau);
}

/* ── Champ média (image + audio) ── */
function htmlChampMedia(c, i, champ, labelTexte, placeholder) {
    const cleImage = champ + 'Image';
    const cleAudio = champ + 'Audio';
    const hasImage = !!c[cleImage];
    const hasAudio = !!c[cleAudio];
    return `
    <div class="champ-carte">
        <div class="entete-champ">
            <span class="label-modale">${labelTexte}</span>
            <div class="outils-champ">
                <button type="button" class="btn-outil btn-formule" data-idx="${i}" data-champ="${champ}" onclick="ouvrirEditeurFormule(this)" title="Insérer une formule mathématique" aria-label="Insérer une formule mathématique">
                    <span class="outil-pict outil-sigma">Σ</span><span class="outil-label">Formule</span>
                </button>
                <label class="btn-outil" title="Ajouter une image" aria-label="Ajouter une image">
                    <svg class="outil-pict" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="M21 15l-5-5L5 21"/></svg><span class="outil-label">Image</span>
                    <input type="file" accept="image/*" class="input-image-champ" data-idx="${i}" data-champ="${champ}" style="display:none;">
                </label>
                <button type="button" class="btn-outil btn-dictee" data-idx="${i}" data-champ="${champ}" onclick="demarrerDicteeChamp(this)" title="Dicter le texte au micro" aria-label="Dicter le texte au micro">
                    <svg class="outil-pict" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg><span class="outil-label">Dicter</span>
                </button>
                <button type="button" class="btn-outil btn-audio-rec" data-idx="${i}" data-champ="${champ}" onclick="demarrerEnregistrement(${i},'${champ}',this)" title="Enregistrer ma voix sur ce champ" aria-label="Enregistrer ma voix sur ce champ">
                    <svg class="outil-pict" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><line x1="4" y1="10" x2="4" y2="14"/><line x1="8" y1="6" x2="8" y2="18"/><line x1="12" y1="3" x2="12" y2="21"/><line x1="16" y1="8" x2="16" y2="16"/><line x1="20" y1="10" x2="20" y2="14"/></svg><span class="outil-label">Audio</span>
                </button>
            </div>
        </div>
        <textarea rows="1" class="champ-modale input-champ-texte" data-idx="${i}" data-champ="${champ}" placeholder="${placeholder}" style="margin-bottom:4px;resize:none;overflow:hidden;">
${echapperHtml(c[champ] || '')}</textarea>
        <div class="apercu-formule" data-idx="${i}" data-champ="${champ}" style="display:none;"></div>
        ${hasImage ? `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
            <img src="${c[cleImage]}" style="width:48px;height:48px;object-fit:cover;border-radius:8px;flex-shrink:0;">
            <button class="icon-btn danger" style="font-size:11px;" onclick="supprimerImageChamp(${i},'${champ}')">🗑 Image</button>
        </div>` : ''}
        ${hasAudio ? `<div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
            <audio src="${c[cleAudio]}" controls style="height:28px;flex:1;"></audio>
            <button class="icon-btn danger" style="font-size:11px;" onclick="supprimerAudio(${i},'${champ}')">🗑</button>
        </div>` : ''}
    </div>`;
}

/* ── Dictée vocale (reconnaissance vocale → remplit un champ texte) ── */
let reconnaissanceEnCours = null;

function langueDicteeSupport() {
    // La reconnaissance vocale ne connaît pas "la" (latin) : on retombe sur le français.
    const l = supportActif && supportActif.langue;
    return (l && l !== 'la') ? l : 'fr-FR';
}

function demarrerDictee(inputEl, btnEl) {
    if (!inputEl) return;
    // Un appui pendant que ça écoute déjà arrête la dictée en cours.
    if (reconnaissanceEnCours) {
        reconnaissanceEnCours.stop();
        return;
    }
    const SpeechRecognitionAPI = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognitionAPI) {
        alert("La dictée vocale n'est pas disponible sur ce navigateur.");
        return;
    }
    const reco = new SpeechRecognitionAPI();
    reco.lang = langueDicteeSupport();
    reco.interimResults = false;
    reco.maxAlternatives = 1;

    const valeurDepart = inputEl.value || '';
    const prefixe = valeurDepart && !/\s$/.test(valeurDepart) ? valeurDepart + ' ' : valeurDepart;

    reco.onresult = (ev) => {
        let transcription = '';
        for (let i = 0; i < ev.results.length; i++) transcription += ev.results[i][0].transcript;
        inputEl.value = prefixe + transcription;
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    };
    reco.onerror = (ev) => {
        if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
            alert("La dictée vocale n'a pas pu démarrer (micro refusé ou indisponible).");
        }
    };
    reco.onend = () => {
        reconnaissanceEnCours = null;
        if (btnEl) btnEl.classList.remove('enregistrement');
    };

    try {
        reco.start();
        reconnaissanceEnCours = reco;
        if (btnEl) btnEl.classList.add('enregistrement');
    } catch (e) {
        alert("La dictée vocale n'a pas pu démarrer.");
    }
}

// À appeler chaque fois que le bouton 🎤 qui a démarré la dictée risque de
// disparaître (fermeture de la bulle d'indice, changement de vue...) : sans
// ça, le micro continue d'écouter sans qu'aucun bouton visible ne permette
// de l'arrêter.
function arreterDicteeEnCours() {
    if (reconnaissanceEnCours) {
        try { reconnaissanceEnCours.abort(); } catch (e) { /* déjà arrêtée */ }
    }
}

// Utilisé par les champs de carte (question/réponse/exemple/indice) :
// retrouve le champ texte voisin du bouton 🎤 dans sa carte.
function demarrerDicteeChamp(btnEl) {
    const conteneur = btnEl.closest('.champ-carte');
    const inputEl = conteneur ? conteneur.querySelector('.input-champ-texte') : null;
    demarrerDictee(inputEl, btnEl);
}

/* ── Édition des cartes ── */
function chargerEditionTexte() {
    document.getElementById('titreHeader').textContent = supportActif.nom;
    const conteneur = document.getElementById('listeCartesTexte');
    document.getElementById('champLangueSupport').value = supportActif.langue || 'fr-FR';

    if (supportActif.cartes.length === 0) {
        conteneur.innerHTML = '<div class="vide" style="padding:20px 10px;">Aucune carte pour l\'instant. Ajoute ta première question/réponse.</div>';
    } else {
        conteneur.innerHTML = supportActif.cartes.map((c, i) => `
            <div class="ligne-carte-texte">
                <div class="carte-texte-bandeau" style="background:${COULEURS_ZONES[i % COULEURS_ZONES.length].bord};">Carte ${i + 1}</div>
                <div class="champs-carte-empiles">
                    ${htmlChampMedia(c, i, 'question', 'Question', "Ex : Capitale de l'Espagne")}
                    ${htmlChampMedia(c, i, 'reponse', 'Réponse', 'Ex : Madrid')}
                    ${htmlChampMedia(c, i, 'exemple', 'Phrase d\'exemple (facultatif)', 'Ex : Madrid es la capital de España.')}
                    ${htmlChampMedia(c, i, 'indice', '💡 Indice (facultatif)', 'Ex : commence par M...')}
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <button class="icon-btn" data-dupl-carte="${i}" title="Dupliquer cette carte">⧉ Dupliquer</button>
                    <button class="icon-btn danger" data-suppr-carte="${i}">🗑</button>
                </div>
            </div>
        `).join('');

        // Textes (champ multi-lignes : Entrée = retour à la ligne)
        conteneur.querySelectorAll('.input-champ-texte').forEach(inp => {
            ajusterHauteurChamp(inp);
            majApercuFormuleChamp(inp);
            inp.addEventListener('input', () => {
                supportActif.cartes[parseInt(inp.dataset.idx, 10)][inp.dataset.champ] = inp.value;
                sauvegarderSupportsDifferee();
                ajusterHauteurChamp(inp);
                majApercuFormuleChamp(inp);
            });
            // Mémorise la position du curseur : le bouton Σ lui fait perdre le
            // focus avant qu'on sache où insérer la formule.
            inp.addEventListener('blur', () => {
                inp.dataset.curseur = String(inp.selectionStart);
                inp.dataset.modeBrut = '';
                majApercuFormuleChamp(inp);   // champ quitté : on remontre la formule, pas son code
            });
        });
        // Zone "formule rendue" : un tap sur une formule la modifie, ailleurs on édite le texte
        if (!conteneur.dataset.clicsFormulesInit) {
            conteneur.dataset.clicsFormulesInit = '1';
            conteneur.addEventListener('click', (ev) => {
                const zone = ev.target.closest('.champ-rendu');
                if (!zone) return;
                const champ = zone.parentElement.querySelector('.input-champ-texte');
                if (!champ) return;
                const formule = ev.target.closest('.formule-cliquable');
                if (formule) {
                    modifierFormuleExistante(champ, parseInt(formule.dataset.i0, 10), parseInt(formule.dataset.i1, 10), formule.dataset.latex, formule.dataset.disp === '1');
                } else {
                    champ.dataset.modeBrut = '1';
                    majApercuFormuleChamp(champ);
                    champ.focus();
                    champ.setSelectionRange(champ.value.length, champ.value.length);
                }
            });
        }
        // Duplication : la copie se place juste après l'originale
        conteneur.querySelectorAll('[data-dupl-carte]').forEach(btn => btn.addEventListener('click', () => {
            const i = parseInt(btn.dataset.duplCarte, 10);
            supportActif.cartes.splice(i + 1, 0, JSON.parse(JSON.stringify(supportActif.cartes[i])));
            recalerEtatCartes(supportActif, k => (k > i ? k + 1 : k));
            sauvegarderSupports();
            chargerEditionTexte();
            const copie = conteneur.querySelector('.input-champ-texte[data-idx="' + (i + 1) + '"][data-champ="question"]');
            if (copie) { copie.focus(); copie.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
        }));
        // Images par champ
        conteneur.querySelectorAll('.input-image-champ').forEach(inp => inp.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (!file) return;
            const idx = parseInt(inp.dataset.idx, 10);
            const champ = inp.dataset.champ;
            compresserImageFichier(file, 600, 0.82, dataUrl => {
                supportActif.cartes[idx][champ + 'Image'] = dataUrl;
                sauvegarderSupports();
                chargerEditionTexte();
            });
        }));
        // Suppression carte (les progressions des cartes suivantes sont recalées)
        conteneur.querySelectorAll('[data-suppr-carte]').forEach(btn => btn.addEventListener('click', () => {
            const d = parseInt(btn.dataset.supprCarte, 10);
            supportActif.cartes.splice(d, 1);
            recalerEtatCartes(supportActif, k => (k === d ? null : (k > d ? k - 1 : k)));
            sauvegarderSupports();
            chargerEditionTexte();
        }));
    }
    definirTexte('compteurCartesTexte', supportActif.cartes.length + ' carte' + (supportActif.cartes.length === 1 ? '' : 's'));
    const wrapRevFlash = document.getElementById('wrapReviserFlash');
    if (wrapRevFlash) wrapRevFlash.style.display = supportActif.cartes.length > 0 ? 'flex' : 'none';
}

function supprimerImageChamp(idx, champ) {
    delete supportActif.cartes[idx][champ + 'Image'];
    sauvegarderSupports();
    chargerEditionTexte();
}

/* ── Champs de carte multi-lignes + aperçu des formules ── */
function ajusterHauteurChamp(ta) {
    ta.style.height = 'auto';
    ta.style.height = (ta.scrollHeight + 2) + 'px';
}

/* ── Champ qui contient une formule ──
   Une fois la formule saisie, le champ n'affiche plus son code (illisible pour
   un élève) mais la formule mise en forme. Un tap sur une formule la rouvre
   dans l'éditeur ; un tap ailleurs rend le texte modifiable (le code, lui,
   n'apparaît que dans ce cas, et pendant la saisie manuelle). */
function majApercuFormuleChamp(ta) {
    const zone = ta.parentElement.querySelector('.apercu-formule[data-idx="' + ta.dataset.idx + '"][data-champ="' + ta.dataset.champ + '"]');
    if (!zone) return;
    if (!contientFormule(ta.value)) {
        ta.style.display = '';
        ajusterHauteurChamp(ta);
        zone.style.display = 'none';
        zone.className = 'apercu-formule';
        zone.textContent = '';   // pas de pastilles fantômes dans la zone masquée
        return;
    }
    // Pendant qu'on écrit dans le champ, on ne le masque surtout pas :
    // il reste visible avec un aperçu en direct dessous.
    const enSaisie = document.activeElement === ta || ta.dataset.modeBrut === '1';
    if (enSaisie) {
        ta.style.display = '';
        ajusterHauteurChamp(ta);
        zone.style.display = '';
        zone.className = 'apercu-formule';
        ecrireTexteRiche(zone, ta.value);
        return;
    }
    ta.style.display = 'none';
    zone.style.display = '';
    zone.className = 'apercu-formule champ-rendu';
    construireChampRendu(zone, ta.value);
}

// Construit l'affichage "formule rendue" : le texte, et chaque formule dans
// une pastille cliquable qui garde sa position dans le texte brut.
function construireChampRendu(zone, texte) {
    zone.textContent = '';
    const contenu = document.createElement('div');
    contenu.className = 'rendu-contenu';
    decouperFormules(texte).forEach(sg => {
        if (sg.type === 'txt') { contenu.appendChild(document.createTextNode(sg.v)); return; }
        const el = document.createElement(sg.type === 'disp' ? 'div' : 'span');
        el.className = 'formule-cliquable';
        el.dataset.i0 = String(sg.i0);
        el.dataset.i1 = String(sg.i1);
        el.dataset.latex = sg.v;
        el.dataset.disp = sg.type === 'disp' ? '1' : '';
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', 'Modifier cette formule');
        el.textContent = '…';
        contenu.appendChild(el);
    });
    zone.appendChild(contenu);
    const aide = document.createElement('div');
    aide.className = 'rendu-aide';
    aide.textContent = 'Tape sur une formule pour la modifier, ailleurs pour modifier le texte.';
    zone.appendChild(aide);
    chargerKatex().then(ok => {
        contenu.querySelectorAll('.formule-cliquable').forEach(el => {
            if (!ok) { el.textContent = el.dataset.latex; return; }
            try {
                el.innerHTML = window.katex.renderToString(el.dataset.latex, { throwOnError: false, displayMode: el.dataset.disp === '1' });
            } catch (e) { el.textContent = el.dataset.latex; }
        });
    });
}

/* ── Éditeur de formules ──
   Une palette de modèles (fraction, puissance, racine...) insère l'écriture
   LaTeX dans une zone de saisie avec aperçu en direct ; "Insérer" place la
   formule, entre dollars, à l'endroit du curseur dans le champ de la carte. */
const MODELES_FORMULE = [
    // [libellé du bouton, texte inséré, position du curseur dans ce texte]
    ['a⁄b', '\\frac{}{}', 6],
    ['x²', '^{2}', 4],
    ['xⁿ', '^{}', 2],
    ['xₙ', '_{}', 2],
    ['√', '\\sqrt{}', 6],
    ['π', '\\pi ', 4],
    ['×', '\\times ', 7],
    ['÷', '\\div ', 5],
    ['·', '\\cdot ', 6],
    ['±', '\\pm ', 4],
    ['≤', '\\leq ', 5],
    ['≥', '\\geq ', 5],
    ['≠', '\\neq ', 5],
    ['≈', '\\approx ', 8],
    ['°', '^{\\circ}', 9],
    ['%', '\\%', 2],
    ['( )', '\\left(  \\right)', 7],
    ['→', '\\rightarrow ', 12]
];
let champFormuleCible = null;
let positionFormuleCible = 0;
let formuleEnEdition = null;   // { i0, i1, disp } quand on modifie une formule existante

function preparerModalFormule(titre, latex, edition) {
    const palette = document.getElementById('paletteFormule');
    if (!palette.dataset.pret) {
        palette.dataset.pret = '1';
        MODELES_FORMULE.forEach(([libelle, texte, curseur]) => {
            const b = document.createElement('button');
            b.type = 'button';
            b.className = 'btn-modele-formule';
            b.textContent = libelle;
            b.addEventListener('click', () => insererModeleFormule(texte, curseur));
            palette.appendChild(b);
        });
        document.getElementById('champFormule').addEventListener('input', majApercuEditeurFormule);
    }
    document.getElementById('titreModalFormule').textContent = titre;
    document.getElementById('btnValiderFormule').textContent = edition ? 'Enregistrer' : 'Insérer';
    document.getElementById('btnSupprimerFormule').style.display = edition ? '' : 'none';
    document.getElementById('champFormule').value = latex;
    majApercuEditeurFormule();
    document.getElementById('modalFormule').classList.add('ouverte');
    setTimeout(() => document.getElementById('champFormule').focus(), 50);
}

// Bouton Σ : nouvelle formule, insérée à l'endroit du curseur (ou à la fin).
function ouvrirEditeurFormule(btn) {
    const ta = btn.closest('.champ-carte').querySelector('.input-champ-texte');
    if (!ta) return;
    champFormuleCible = ta;
    formuleEnEdition = null;
    positionFormuleCible = ta.dataset.curseur !== undefined
        ? Math.min(parseInt(ta.dataset.curseur, 10), ta.value.length)
        : ta.value.length;
    preparerModalFormule('Insérer une formule', '', false);
}

// Tap sur une formule déjà saisie : on la rouvre pour la modifier.
function modifierFormuleExistante(ta, i0, i1, latex, disp) {
    champFormuleCible = ta;
    formuleEnEdition = { i0: i0, i1: i1, disp: disp };
    preparerModalFormule('Modifier la formule', latex, true);
}

function fermerEditeurFormule() {
    document.getElementById('modalFormule').classList.remove('ouverte');
    champFormuleCible = null;
    formuleEnEdition = null;
}

function insererModeleFormule(texte, curseur) {
    const champ = document.getElementById('champFormule');
    const debut = champ.selectionStart, fin = champ.selectionEnd;
    champ.value = champ.value.slice(0, debut) + texte + champ.value.slice(fin);
    const pos = debut + curseur;
    champ.focus();
    champ.setSelectionRange(pos, pos);
    majApercuEditeurFormule();
}

function majApercuEditeurFormule() {
    const zone = document.getElementById('apercuFormule');
    const latex = document.getElementById('champFormule').value.trim();
    if (!latex) {
        zone.textContent = 'L\'aperçu de ta formule apparaît ici.';
        zone.classList.add('vide');
        return;
    }
    zone.classList.remove('vide');
    // Les $ entourent la formule : on réutilise le même rendu que pour les cartes.
    ecrireTexteRiche(zone, '$' + latex.replace(/\$/g, '\\$') + '$');
}

function insererFormule() {
    const latex = document.getElementById('champFormule').value.trim();
    const ta = champFormuleCible;
    if (!latex || !ta) { fermerEditeurFormule(); return; }
    const contenu = latex.replace(/\$/g, '\\$');
    if (formuleEnEdition) {
        // Remplace la formule existante, sur sa position dans le texte brut
        const d = formuleEnEdition.disp ? '$$' : '$';
        ta.value = ta.value.slice(0, formuleEnEdition.i0) + d + contenu + d + ta.value.slice(formuleEnEdition.i1);
    } else {
        // Une espace est ajoutée si la formule se collerait au mot précédent
        const avant = ta.value.slice(0, positionFormuleCible);
        const formule = (avant && !/\s$/.test(avant) ? ' ' : '') + '$' + contenu + '$';
        ta.value = avant + formule + ta.value.slice(positionFormuleCible);
    }
    terminerEditionFormule(ta);
}

function supprimerFormuleEnEdition() {
    const ta = champFormuleCible;
    if (!ta || !formuleEnEdition) { fermerEditeurFormule(); return; }
    ta.value = ta.value.slice(0, formuleEnEdition.i0) + ta.value.slice(formuleEnEdition.i1);
    terminerEditionFormule(ta);
}

// Enregistre, ajuste le champ, et le laisse en affichage "formule rendue" :
// on ne redonne surtout pas le focus au champ, ce qui ferait réapparaître le code.
function terminerEditionFormule(ta) {
    ta.dataset.modeBrut = '';
    ta.dataset.curseur = String(ta.value.length);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    fermerEditeurFormule();
}

// Langue utilisée pour la reconnaissance vocale (dictée) sur les champs de
// cette fiche — voir langueDicteeSupport(). Ne sert plus à une voix de
// lecture (la synthèse vocale a été retirée, jugée de trop mauvaise qualité).
function changerLangueSupport(valeur) {
    if (!supportActif) return;
    supportActif.langue = valeur;
    sauvegarderSupports();
}

function changerStyleRevelation(valeur) {
    if (!supportActif) return;
    supportActif.styleRevelation = valeur;
    sauvegarderSupports();
}

function ajouterCarteTexte() {
    supportActif.cartes.push({ question: '', reponse: '', exemple: '' });
    sauvegarderSupports();
    chargerEditionTexte();
    setTimeout(() => {
        const champs = document.querySelectorAll('.input-champ-texte[data-champ="question"]');
        if (champs.length) {
            const dernier = champs[champs.length - 1];
            dernier.focus();
            dernier.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
    }, 50);
}

/* ---------------- Mode Texte : révision (Leitner) ---------------- */

let etatRevisionTexte = null;
let modeSessionMelangee = false;

function initEtatRevisionTexte() {
    etatRevisionTexte = supportActif.etat || (supportActif.etat = {});
    supportActif.cartes.forEach((c, i) => {
        if (!etatRevisionTexte[i]) etatRevisionTexte[i] = { box: 1, nextDue: todayStr(), indicePerso: '', autoExplication: '' };
        if (etatRevisionTexte[i].indicePerso === undefined) etatRevisionTexte[i].indicePerso = '';
        if (etatRevisionTexte[i].autoExplication === undefined) etatRevisionTexte[i].autoExplication = '';
    });
    sauvegarderSupports();
}

function estDueTexte(i) { return etatRevisionTexte[i].nextDue <= todayStr(); }

function getSupportParId(id) { return supports.find(s => s.id === id); }
function getEtatCarte(carteEl) {
    const s = getSupportParId(carteEl.dataset.supportId);
    return s.etat[carteEl.dataset.idx];
}
function getDonneesCarte(carteEl) {
    const s = getSupportParId(carteEl.dataset.supportId);
    return s.cartes[carteEl.dataset.idx];
}

function creerElementCarte(support, idx) {
    const c = support.cartes[idx];
    const etat = support.etat[idx];
    const modeFlip = (support.styleRevelation || 'flou') === 'flip';

    const carte = document.createElement('div');
    carte.className = 'carte-revision-texte' + (modeFlip ? ' mode-flip' : '');
    carte.dataset.supportId = support.id;
    carte.dataset.idx = idx;

    const question = document.createElement('div');
    question.className = 'question-texte';
    const texteQuestion = document.createElement('span');
    ecrireTexteRiche(texteQuestion, c.question);
    question.appendChild(texteQuestion);
    if (modeSessionMelangee) {
        const etiquette = document.createElement('div');
        etiquette.className = 'etiquette-support-melange';
        etiquette.textContent = '📂 ' + support.nom;
        carte.appendChild(etiquette);
    }
    carte.appendChild(question);

    if (c.image) {
        const img = document.createElement('img');
        img.className = 'image-carte-revision';
        img.src = c.image;
        carte.appendChild(img);
    }

    const confianceBar = document.createElement('div');
    confianceBar.className = 'confiance-bar';
    [['sur', '🟢 Sûr'], ['incertain', '🟡 Incertain'], ['aucune', '🔴 Aucune idée']].forEach(([val, label]) => {
        const b = document.createElement('button');
        b.className = 'btn-confiance btn-confiance-' + val;
        b.textContent = label;
        b.addEventListener('click', (ev) => {
            ev.stopPropagation();
            carte.dataset.confiance = val;
            toggleReveleTexte(carte);
        });
        confianceBar.appendChild(b);
    });
    carte.appendChild(confianceBar);

    // En mode simple, la barre de confiance est masquée : un tap direct sur la carte révèle la réponse.
    carte.addEventListener('click', (ev) => {
        if (document.body.classList.contains('mode-simple') && !carte.classList.contains('revele')) {
            if (!carte.dataset.confiance) carte.dataset.confiance = 'sur';
            toggleReveleTexte(carte);
        }
    });

    const reponseWrap = document.createElement('div');
    reponseWrap.className = 'reponse-wrap';

    // Contenu de la réponse (texte + exemple + audio), commun aux deux styles
    const contenuReponse = document.createElement('div');
    const reponse = document.createElement('div');
    reponse.className = 'reponse-texte';
    ecrireTexteRiche(reponse, c.reponse);
    contenuReponse.appendChild(reponse);
    if (c.exemple) {
        const exemple = document.createElement('div');
        exemple.className = 'exemple-texte';
        ecrireTexteRiche(exemple, '« ' + c.exemple + ' »');
        contenuReponse.appendChild(exemple);
    }

    if (modeFlip) {
        const inner = document.createElement('div');
        inner.className = 'reponse-inner';
        const faceAvant = document.createElement('div');
        faceAvant.className = 'face-carte face-avant';
        faceAvant.textContent = '🂠 Tape pour retourner';
        const faceArriere = document.createElement('div');
        faceArriere.className = 'face-carte face-arriere';
        faceArriere.appendChild(contenuReponse);
        inner.appendChild(faceAvant);
        inner.appendChild(faceArriere);
        reponseWrap.appendChild(inner);
    } else {
        reponseWrap.appendChild(contenuReponse);
    }

    const niveau = document.createElement('div');
    niveau.className = 'boite-niveau';
    reponseWrap.appendChild(niveau);

    const indiceBtn = document.createElement('div');
    indiceBtn.className = 'indice-btn';
    indiceBtn.textContent = '💡';
    indiceBtn.addEventListener('click', (ev) => { ev.stopPropagation(); carte.classList.toggle('indice-actif'); });
    reponseWrap.appendChild(indiceBtn);

    const panel = document.createElement('div');
    panel.className = 'indice-panel';
    panel.addEventListener('click', (ev) => ev.stopPropagation());
    const labelPerso = document.createElement('span');
    labelPerso.className = 'indice-perso-label';
    labelPerso.textContent = '✏️ Mon indice personnel';
    panel.appendChild(labelPerso);
    const inputPerso = document.createElement('input');
    inputPerso.type = 'text';
    inputPerso.className = 'indice-perso-input';
    inputPerso.placeholder = 'Ex : ça me fait penser à...';
    inputPerso.value = etat.indicePerso || '';
    inputPerso.addEventListener('input', () => { etat.indicePerso = inputPerso.value; sauvegarderSupportsDifferee(); });
    panel.appendChild(inputPerso);
    reponseWrap.appendChild(panel);

    carte.appendChild(reponseWrap);

    const declare = document.createElement('div');
    declare.className = 'declare-texte';
    const btnOk = document.createElement('button');
    btnOk.className = 'btn-ok';
    btnOk.textContent = '✓ Je savais';
    btnOk.addEventListener('click', (ev) => { ev.stopPropagation(); declarerTexte(carte, true); });
    const btnNon = document.createElement('button');
    btnNon.className = 'btn-non';
    btnNon.textContent = '✗ Je ne savais pas';
    btnNon.addEventListener('click', (ev) => { ev.stopPropagation(); declarerTexte(carte, false); });
    declare.appendChild(btnOk);
    declare.appendChild(btnNon);
    carte.appendChild(declare);

    const explicationWrap = document.createElement('div');
    explicationWrap.className = 'explication-wrap';
    const explicationLabel = document.createElement('span');
    explicationLabel.className = 'indice-perso-label';
    explicationLabel.textContent = '🤔 Comment je m\'en suis souvenu ?';
    explicationWrap.appendChild(explicationLabel);
    const inputExplication = document.createElement('input');
    inputExplication.type = 'text';
    inputExplication.className = 'indice-perso-input';
    inputExplication.placeholder = 'Ex : ça ressemble au mot français...';
    inputExplication.value = etat.autoExplication || '';
    inputExplication.addEventListener('click', (ev) => ev.stopPropagation());
    inputExplication.addEventListener('input', () => { etat.autoExplication = inputExplication.value; sauvegarderSupportsDifferee(); });
    explicationWrap.appendChild(inputExplication);
    carte.appendChild(explicationWrap);

    return carte;
}

function construireVueRevisionTexte() {
    document.getElementById('titreHeader').textContent = supportActif.nom;
    modeSessionMelangee = false;
    initEtatRevisionTexte();

    (document.getElementById('controlesSeulTexte') || {style:{}}).style.display = '';
    (document.getElementById('controlesExercicesTexte') || {style:{}}).style.display = '';
    (document.getElementById('segmenteTexte') || {style:{}}).style.display = '';

    const mode = supportActif.mode || 'simple';
    document.body.classList.toggle('mode-simple', mode === 'simple');
    document.querySelectorAll('#segmenteTexte .mode-btn').forEach(b => b.classList.toggle('actif', b.dataset.mode === mode));
    document.querySelector('#segmenteTexte .thumb').classList.toggle('pos-1', mode === 'complet');
    document.body.classList.remove('filtre-actif');
    document.getElementById('btnFiltreTexte').textContent = '📅 Cartes à réviser';

    const conteneur = document.getElementById('listeRevisionTexte');
    conteneur.innerHTML = '';
    const ordre = supportActif.cartes.map((c, i) => i);
    for (let i = ordre.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ordre[i], ordre[j]] = [ordre[j], ordre[i]];
    }
    ordre.forEach(i => conteneur.appendChild(creerElementCarte(supportActif, i)));

    actualiserAffichageRevisionTexte();
}

// Point 1 — lance une session couvrant toutes les fiches liées à une
// évaluation de l'agenda (pas seulement les cartes dues aujourd'hui : on
// révise par anticipation avant un contrôle).
function reviserPourEvaluation(objectifId) {
    const obj = objectifs.find(o => o.id === objectifId);
    if (!obj) return;
    const idsLies = obj.supportIds || [];
    const supportsLies = supports.filter(s => idsLies.includes(s.id));
    const supportsTexte = supportsLies.filter(s => s.type === 'texte' && (s.cartes || []).length > 0);

    if (supportsTexte.length > 0) {
        const paires = [];
        supportsTexte.forEach(s => {
            const etat = s.etat || (s.etat = {});
            (s.cartes || []).forEach((c, i) => {
                if (!etat[i]) etat[i] = { box: 1, nextDue: todayStr(), indicePerso: '', autoExplication: '' };
                paires.push({ support: s, idx: i });
            });
        });
        melangerTableau(paires);
        supportActif = null;
        modeSessionMelangee = true;
        afficherVue('revisionCarte');
        document.getElementById('titreHeader').textContent = '🔀 ' + (obj.matiere || obj.titre);
        construireVueRevisionCarte(paires);
        return;
    }

    const supportImage = supportsLies.find(s => s.type === 'image' && (s.pages || []).some(p => p.zones.length > 0));
    if (supportImage) { ouvrirRevision(supportImage.id); return; }

    alert("Aucune fiche à réviser pour ce contrôle pour l'instant.");
}

function ouvrirSessionMelangee(matiere) {
    const paires = [];
    supports.forEach(s => {
        if (s.type !== 'texte') return;
        if (matiere && (s.matiere || 'Autre') !== matiere) return;
        const etat = s.etat || (s.etat = {});
        (s.cartes || []).forEach((c, i) => {
            if (!etat[i]) etat[i] = { box: 1, nextDue: todayStr(), indicePerso: '', autoExplication: '' };
            if (etat[i].nextDue <= todayStr()) paires.push({ support: s, idx: i });
        });
    });
    if (paires.length === 0) {
        alert(matiere
            ? "Aucune fiche due aujourd'hui dans « " + matiere + " »."
            : "Aucune carte à réviser aujourd'hui parmi tes Flashcards. Reviens plus tard, ou ouvre une fiche en particulier pour réviser par anticipation.");
        return;
    }
    // Les plus en retard (date d'échéance la plus ancienne) passent en priorité.
    paires.sort((a, b) => a.support.etat[a.idx].nextDue.localeCompare(b.support.etat[b.idx].nextDue));
    const nbReportees = Math.max(0, paires.length - PLAFOND_PAR_JOUR);
    const paireRetenues = paires.slice(0, PLAFOND_PAR_JOUR);
    // Mélange ensuite l'ordre de présentation (entrelacement), une fois la sélection des plus prioritaires faite.
    for (let i = paireRetenues.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [paireRetenues[i], paireRetenues[j]] = [paireRetenues[j], paireRetenues[i]];
    }
    sauvegarderSupports();

    supportActif = null;
    modeSessionMelangee = true;
    afficherVue('revisionCarte');
    document.getElementById('titreHeader').textContent = matiere ? '🔀 ' + matiere : '🔀 Session mélangée';
    if (nbReportees > 0) {
        const note = document.createElement('div');
        note.style.cssText = 'font-size:13px;color:var(--gris-texte);text-align:center;margin-bottom:10px;';
        note.textContent = '📦 ' + nbReportees + " carte(s) dues supplémentaires reportées à demain.";
        document.getElementById('vueRevisionCarte').prepend(note);
    }
    construireVueRevisionCarte(paireRetenues);
}

function toggleReveleTexte(carte) { carte.classList.toggle('revele'); }

function declarerTexte(carteEl, bon) {
    carteEl.classList.remove('correcte', 'incorrecte');
    carteEl.classList.add(bon ? 'correcte' : 'incorrecte');
    const etat = getEtatCarte(carteEl);
    const support = getSupportParId(carteEl.dataset.supportId);
    const confiance = carteEl.dataset.confiance || 'sur';

    majEchecsConsecutifs(etat, bon);

    if ((support.mode || 'simple') === 'complet') {
        appliquerSM2(etat, qualiteSM2(bon, confiance));
    } else {
        if (!bon) {
            etat.box = 1;
        } else if (confiance === 'aucune') {
            etat.box = 1; // bonne réponse mais sans certitude : pas de progression, ça ressemble à de la chance
        } else if (confiance === 'incertain') {
            etat.box = Math.min(3, etat.box + 1); // progression plafonnée, retest plus rapproché
        } else {
            etat.box = Math.min(5, etat.box + 1);
        }
        etat.nextDue = addDays(todayStr(), INTERVALLES[etat.box - 1]);
    }

    sauvegarderSupports();
    afficherToastTexte(bon);
    actualiserAffichageRevisionTexte();
}

function afficherToastTexte(bon) {
    const bonnes = document.querySelectorAll('#listeRevisionTexte .carte-revision-texte.correcte').length;
    const mauvaises = document.querySelectorAll('#listeRevisionTexte .carte-revision-texte.incorrecte').length;
    const total = document.querySelectorAll('#listeRevisionTexte .carte-revision-texte').length;
    const toast = document.getElementById('toast');
    document.getElementById('toastMsg').textContent = bon ? '✅ Bonne réponse !' : '❌ À revoir !';
    document.getElementById('toastScore').textContent = bonnes + ' ✅  /  ' + mauvaises + ' ❌  (sur ' + total + ')';
    toast.classList.remove('bonne', 'mauvaise');
    toast.classList.add(bon ? 'bonne' : 'mauvaise');
    toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 1500);
}

function actualiserAffichageRevisionTexte() {
    document.querySelectorAll('#listeRevisionTexte .carte-revision-texte').forEach(c => {
        const e = getEtatCarte(c);
        const support = getSupportParId(c.dataset.supportId);
        const niveau = c.querySelector('.boite-niveau');
        const enComplet = (support.mode || 'simple') === 'complet';
        niveau.textContent = (enComplet && e.intervalle !== undefined) ? e.intervalle + 'j' : e.box;
        niveau.title = enComplet ? 'Intervalle actuel : ' + (e.intervalle || 1) + ' jour(s) · facilité ' + (e.easeFactor ? e.easeFactor.toFixed(2) : '2.50') : 'Boîte ' + e.box;
        niveau.className = 'boite-niveau niveau-' + e.box;
        c.classList.toggle('due', e.nextDue <= todayStr());
        c.classList.toggle('difficile', !!e.difficile);
    });
    majCompteurRevisionTexte();
    actualiserResumeBoitesTexte();
}

function majCompteurRevisionTexte() {
    const total = document.querySelectorAll('#listeRevisionTexte .carte-revision-texte').length;
    const bonnes = document.querySelectorAll('#listeRevisionTexte .carte-revision-texte.correcte').length;
    const mauvaises = document.querySelectorAll('#listeRevisionTexte .carte-revision-texte.incorrecte').length;
    ((document.getElementById('compteurRevisionTexte') || {})).textContent = '✅ ' + bonnes + '   ❌ ' + mauvaises + '   (sur ' + total + ' cartes, cette session)';
}

function actualiserResumeBoitesTexte() {
    const counts = [0, 0, 0, 0, 0], duesParBoite = [0, 0, 0, 0, 0];
    let total = 0, duesTotal = 0;
    document.querySelectorAll('#listeRevisionTexte .carte-revision-texte').forEach(c => {
        const e = getEtatCarte(c);
        counts[e.box - 1]++;
        total++;
        if (e.nextDue <= todayStr()) { duesParBoite[e.box - 1]++; duesTotal++; }
    });
    document.getElementById('resumeBoitesTexte').innerHTML = htmlStatsVisuelles(counts, total, duesTotal, 'carte(s)');
}

function remasquerToutRevisionTexte() {
    document.querySelectorAll('#listeRevisionTexte .carte-revision-texte').forEach(c => c.classList.remove('revele', 'correcte', 'incorrecte'));
    majCompteurRevisionTexte();
}

function basculerFiltreTexte() {
    document.body.classList.toggle('filtre-actif');
    const actif = document.body.classList.contains('filtre-actif');
    document.getElementById('btnFiltreTexte').textContent = actif ? '👀 Tout afficher' : '📅 Cartes à réviser';
}

function reinitialiserProgressionTexte() {
    if (modeSessionMelangee) { alert("Ouvre une fiche en particulier pour réinitialiser sa progression."); return; }
    if (!confirm('Effacer toute ta progression sur cette fiche (y compris tes indices personnels) ? Cette action est irréversible.')) return;
    supportActif.etat = {};
    supportActif.cartes.forEach((c, i) => { supportActif.etat[i] = { box: 1, nextDue: todayStr(), indicePerso: '', autoExplication: '' }; });
    etatRevisionTexte = supportActif.etat;
    sauvegarderSupports();
    document.querySelectorAll('#listeRevisionTexte .carte-revision-texte').forEach(c => {
        c.classList.remove('revele', 'correcte', 'incorrecte', 'indice-actif');
        c.querySelectorAll('.indice-perso-input').forEach(inp => inp.value = '');
    });
    actualiserAffichageRevisionTexte();
}

function changerModeTexte(mode) {
    if (modeSessionMelangee) return;
    supportActif.mode = mode;
    document.body.classList.toggle('mode-simple', mode === 'simple');
    document.querySelectorAll('#segmenteTexte .mode-btn').forEach(b => b.classList.toggle('actif', b.dataset.mode === mode));
    document.querySelector('#segmenteTexte .thumb').classList.toggle('pos-1', mode === 'complet');
    if (mode === 'simple') {
        document.body.classList.remove('filtre-actif');
        document.getElementById('btnFiltreTexte').textContent = '📅 Cartes à réviser';
    }
    sauvegarderSupports();
}

/* ---------------- Mode QCM ---------------- */

let qcmEtat = { cartes: [], index: 0, score: 0 };

function lancerQCM() {
    if (!supportActif || supportActif.cartes.length < 4) {
        alert("Il faut au moins 4 cartes dans ce paquet pour lancer un QCM (il en faut assez pour proposer de mauvaises réponses).");
        return;
    }
    const ordre = supportActif.cartes.map((c, i) => i);
    for (let i = ordre.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ordre[i], ordre[j]] = [ordre[j], ordre[i]];
    }
    qcmEtat = { cartes: ordre, index: 0, score: 0 };
    afficherVue('qcmTexte');
    afficherQuestionQCM();
}

function afficherQuestionQCM() {
    ecrireTexteRiche(document.getElementById('feedbackQCM'), '');
    document.getElementById('btnSuivantQCM').style.display = 'none';
    const idx = qcmEtat.cartes[qcmEtat.index];
    const c = supportActif.cartes[idx];
    document.getElementById('progressionQCM').textContent = 'Question ' + (qcmEtat.index + 1) + ' / ' + qcmEtat.cartes.length + '   ·   Score : ' + qcmEtat.score;
    ecrireTexteRiche(document.getElementById('questionQCM'), c.question);
    document.getElementById('imageQCM').innerHTML = c.image ? '<img src="' + c.image + '" class="image-carte-revision">' : '';

    const autresReponses = supportActif.cartes.filter((cc, ii) => ii !== idx && cc.reponse).map(cc => cc.reponse);
    const dispo = autresReponses.slice();
    const leurres = [];
    while (leurres.length < 3 && dispo.length > 0) {
        const r = Math.floor(Math.random() * dispo.length);
        leurres.push(dispo.splice(r, 1)[0]);
    }
    const choix = [c.reponse].concat(leurres);
    for (let i = choix.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [choix[i], choix[j]] = [choix[j], choix[i]];
    }

    const conteneur = document.getElementById('choixQCM');
    conteneur.innerHTML = '';
    choix.forEach(rep => {
        const btn = document.createElement('button');
        btn.className = 'choix-qcm';
        // Une formule rendue change le texte affiché : on repère donc la bonne
        // réponse par un attribut plutôt qu'en comparant le texte du bouton.
        btn.dataset.bonne = (rep === c.reponse) ? '1' : '0';
        ecrireTexteRiche(btn, rep);
        btn.addEventListener('click', () => repondreQCM(btn, rep === c.reponse, idx));
        conteneur.appendChild(btn);
    });
}

function repondreQCM(btnClique, bon, idx) {
    document.querySelectorAll('#choixQCM button').forEach(b => b.disabled = true);
    const c = supportActif.cartes[idx];
    document.querySelectorAll('#choixQCM button').forEach(b => {
        if (b.dataset.bonne === '1') b.classList.add('choix-correct');
    });
    if (!bon) btnClique.classList.add('choix-incorrect');
    if (bon) qcmEtat.score++;
    ecrireTexteRiche(document.getElementById('feedbackQCM'), bon ? '✅ Bonne réponse !' : '❌ La bonne réponse était : ' + c.reponse);
    document.getElementById('btnSuivantQCM').style.display = '';
}

function questionSuivanteQCM() {
    qcmEtat.index++;
    if (qcmEtat.index >= qcmEtat.cartes.length) {
        document.getElementById('questionQCM').textContent = '🏁 Terminé !';
        document.getElementById('imageQCM').innerHTML = '';
        document.getElementById('choixQCM').innerHTML = '';
        ecrireTexteRiche(document.getElementById('feedbackQCM'), '');
        document.getElementById('progressionQCM').textContent = 'Score final : ' + qcmEtat.score + ' / ' + qcmEtat.cartes.length;
        document.getElementById('btnSuivantQCM').style.display = 'none';
        return;
    }
    afficherQuestionQCM();
}

/* ---------------- Mode Écrire (saisie + correction tolérante) ---------------- */

let ecrireEtat = { cartes: [], index: 0, score: 0 };

function lancerEcrire() {
    if (!supportActif || supportActif.cartes.length === 0) { alert('Ajoute au moins une carte avant de lancer cet exercice.'); return; }
    const ordre = supportActif.cartes.map((c, i) => i);
    for (let i = ordre.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ordre[i], ordre[j]] = [ordre[j], ordre[i]];
    }
    ecrireEtat = { cartes: ordre, index: 0, score: 0 };
    afficherVue('ecrireTexte');
    afficherQuestionEcrire();
}

function afficherQuestionEcrire() {
    document.getElementById('feedbackEcrire').textContent = '';
    document.getElementById('btnSuivantEcrire').style.display = 'none';
    document.getElementById('champReponseEcrire').style.display = '';
    document.getElementById('btnValiderEcrire').style.display = '';
    const champ = document.getElementById('champReponseEcrire');
    champ.value = '';
    champ.disabled = false;
    const idx = ecrireEtat.cartes[ecrireEtat.index];
    const c = supportActif.cartes[idx];
    document.getElementById('progressionEcrire').textContent = 'Question ' + (ecrireEtat.index + 1) + ' / ' + ecrireEtat.cartes.length + '   ·   Score : ' + ecrireEtat.score;
    ecrireTexteRiche(document.getElementById('questionEcrire'), c.question);
    document.getElementById('imageEcrire').innerHTML = c.image ? '<img src="' + c.image + '" class="image-carte-revision">' : '';
    champ.focus();
}

function normaliserTexteComparaison(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ');
}

function distanceLevenshtein(a, b) {
    const m = a.length, n = b.length;
    const d = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
    for (let i = 0; i <= m; i++) d[i][0] = i;
    for (let j = 0; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) {
        for (let j = 1; j <= n; j++) {
            d[i][j] = a[i - 1] === b[j - 1] ? d[i - 1][j - 1] : 1 + Math.min(d[i - 1][j], d[i][j - 1], d[i - 1][j - 1]);
        }
    }
    return d[m][n];
}

function validerEcrire() {
    const champ = document.getElementById('champReponseEcrire');
    if (champ.disabled) return;
    champ.disabled = true;
    const idx = ecrireEtat.cartes[ecrireEtat.index];
    const c = supportActif.cartes[idx];
    const saisie = normaliserTexteComparaison(champ.value);
    const attendue = normaliserTexteComparaison(c.reponse);
    const dist = distanceLevenshtein(saisie, attendue);
    const seuil = attendue.length <= 4 ? 0 : (attendue.length <= 8 ? 1 : 2);

    if (saisie === attendue) {
        ecrireEtat.score++;
        document.getElementById('feedbackEcrire').textContent = '✅ Exact !';
    } else if (dist <= seuil) {
        ecrireEtat.score++;
        document.getElementById('feedbackEcrire').textContent = '🟡 Presque ! Réponse attendue : ' + c.reponse + ' (petite faute tolérée, comptée bonne)';
    } else {
        document.getElementById('feedbackEcrire').textContent = '❌ Réponse attendue : ' + c.reponse;
    }
    document.getElementById('btnSuivantEcrire').style.display = '';
}

function questionSuivanteEcrire() {
    ecrireEtat.index++;
    if (ecrireEtat.index >= ecrireEtat.cartes.length) {
        document.getElementById('questionEcrire').textContent = '🏁 Terminé !';
        document.getElementById('imageEcrire').innerHTML = '';
        document.getElementById('champReponseEcrire').style.display = 'none';
        document.getElementById('btnValiderEcrire').style.display = 'none';
        document.getElementById('feedbackEcrire').textContent = '';
        document.getElementById('progressionEcrire').textContent = 'Score final : ' + ecrireEtat.score + ' / ' + ecrireEtat.cartes.length;
        document.getElementById('btnSuivantEcrire').style.display = 'none';
        return;
    }
    afficherQuestionEcrire();
}

function quitterExerciceTexte() {
    afficherVue('revisionTexte');
    construireVueRevisionTexte();
}

/* ---------------- Export PDF du paquet ---------------- */

function exporterPDF() {
    if (!supportActif || supportActif.cartes.length === 0) { alert("Ajoute des cartes avant d'exporter."); return; }
    const zone = document.getElementById('zoneImpressionTexte');
    zone.innerHTML = '<h1 style="text-align:center;">' + echapperHtml(supportActif.nom) + '</h1>'
        + supportActif.cartes.map((c, i) => `
            <div class="ligne-impression">
                <div class="case-impression"><strong>${i + 1}. ${echapperHtml(c.question)}</strong>${c.image ? '<br><img src="' + c.image + '">' : ''}</div>
                <div class="case-impression">${echapperHtml(c.reponse)}${c.exemple ? '<br><em>' + echapperHtml(c.exemple) + '</em>' : ''}</div>
            </div>
        `).join('');
    document.body.classList.add('impression-active');
    window.print();
    setTimeout(() => document.body.classList.remove('impression-active'), 500);
}

/* ================================================================
   MODULES : gélules d'activation/désactivation
   ================================================================ */

const CLE_MODULES = 'modulesActifs';
let modulesActifs = { algo: false, agenda: false };

async function chargerModules() {
    try {
        const db = await ouvrirDB();
        const donnees = await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readonly');
            const req = tx.objectStore(MAGASIN).get(CLE_MODULES);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        // Migration : si ancien format avec 'algo', convertir en 'stats'
        const base = { stats: false, agenda: false };
        const sauvegarde = donnees || {};
        if ('algo' in sauvegarde && !('stats' in sauvegarde)) {
            sauvegarde.stats = sauvegarde.algo;
        }
        return Object.assign(base, sauvegarde);
    } catch (e) {
        try {
            const r = localStorage.getItem('memo_modules_v1');
            const sauvegarde = r ? JSON.parse(r) : {};
            if ('algo' in sauvegarde && !('stats' in sauvegarde)) sauvegarde.stats = sauvegarde.algo;
            return Object.assign({ stats: false, agenda: false }, sauvegarde);
        } catch (e2) { return { stats: false, agenda: false }; }
    }
}

async function sauvegarderModules() {
    try {
        const db = await ouvrirDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readwrite');
            tx.objectStore(MAGASIN).put(modulesActifs, CLE_MODULES);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
    } catch (e) {
        try { localStorage.setItem('memo_modules_v1', JSON.stringify(modulesActifs)); } catch (e2) { /* tant pis */ }
    }
}

function appliquerModules() {
    // Plus de modules configurables — stats toujours visibles, agenda toujours actif
}

async function basculerModule(nom) {
    if (nom === 'agenda') return; // L'agenda est toujours actif
    modulesActifs[nom] = !modulesActifs[nom];
    await sauvegarderModules();
    appliquerModules();
}

/* ================================================================
   AGENDA : calendrier semaine/mois + objectifs d'évaluation
   ================================================================ */

const CLE_OBJECTIFS = 'objectifsRevision';
let objectifs = [];
let agendaVue = 'semaine'; // 'semaine' | 'mois'
let agendaDateRef = new Date(); // date de référence pour navigation
agendaDateRef.setHours(0, 0, 0, 0);
let agendaJourSelectionne = null;

async function chargerObjectifs() {
    try {
        const db = await ouvrirDB();
        const donnees = await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readonly');
            const req = tx.objectStore(MAGASIN).get(CLE_OBJECTIFS);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        });
        return Array.isArray(donnees) ? donnees : [];
    } catch (e) {
        try { const r = localStorage.getItem('memo_objectifs_v1'); return r ? JSON.parse(r) : []; }
        catch (e2) { return []; }
    }
}

async function sauvegarderObjectifs() {
    try {
        const db = await ouvrirDB();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(MAGASIN, 'readwrite');
            tx.objectStore(MAGASIN).put(objectifs, CLE_OBJECTIFS);
            tx.oncomplete = resolve;
            tx.onerror = () => reject(tx.error);
        });
    } catch (e) {
        try { localStorage.setItem('memo_objectifs_v1', JSON.stringify(objectifs)); } catch (e2) { /* tant pis */ }
    }
}

/* -- Navigation -- */
function agendaNaviguer(delta) {
    if (agendaVue === 'semaine') {
        agendaDateRef = new Date(agendaDateRef.getTime() + delta * 7 * 86400000);
    } else {
        agendaDateRef = new Date(agendaDateRef.getFullYear(), agendaDateRef.getMonth() + delta, 1);
    }
    agendaJourSelectionne = null;
    rendreAgenda();
}

function changerVueAgenda(vue) {
    agendaVue = vue;
    agendaJourSelectionne = null;
    rendreAgenda();
}

/* -- Calcul des données par jour -- */
function dateStr(d) { return localeDateStr(d); }

function calculerChargeParsupport() {
    const charge = {}; // { 'YYYY-MM-DD': { revisions: n, objectifs: [{titre,couleur}] } }
    const today = dateStr(new Date());

    // Révisions dues par jour (calcul prospectif sur 60 jours)
    supports.forEach(s => {
        const iterer = (cle, nextDue) => {
            if (!nextDue) return;
            const j = nextDue <= today ? today : nextDue;
            if (!charge[j]) charge[j] = { revisions: 0, objectifs: [] };
            charge[j].revisions++;
        };
        if (s.type === 'texte') {
            (s.cartes || []).forEach((c, i) => { const e = s.etat && s.etat[i]; if (e) iterer(i, e.nextDue); });
        } else {
            (s.pages || []).forEach((page, pi) => {
                page.zones.forEach((z, zi) => { const e = s.etat && s.etat[pi + '_' + zi]; if (e) iterer(pi + '_' + zi, e.nextDue); });
            });
        }
    });

    // Objectifs d'évaluation
    objectifs.forEach(obj => {
        if (!obj.dateEval) return;
        if (!charge[obj.dateEval]) charge[obj.dateEval] = { revisions: 0, objectifs: [] };
        charge[obj.dateEval].objectifs.push({ titre: obj.titre, type: 'evaluation' });
        (obj.joursPlanning || []).forEach(j => {
            if (!charge[j]) charge[j] = { revisions: 0, objectifs: [] };
            charge[j].objectifs.push({ titre: obj.titre, type: 'planifie' });
        });
    });

    return charge;
}

/* -- Données agenda : étiquettes libres (persistées) -- */
const CLE_ETIQUETTES_AGENDA = 'etiquettesAgenda';
let etiquettesAgenda = {}; // { 'YYYY-MM-DD': [{ id, matiere, texte, puce, faite }] }

async function chargerEtiquettesAgenda() {
    try {
        const db = await ouvrirDB();
        const d = await new Promise((res, rej) => {
            const tx = db.transaction(MAGASIN, 'readonly');
            const req = tx.objectStore(MAGASIN).get(CLE_ETIQUETTES_AGENDA);
            req.onsuccess = () => res(req.result);
            req.onerror = () => rej(req.error);
        });
        return d || {};
    } catch (e) {
        try { const r = localStorage.getItem('memo_agenda_etiq_v1'); return r ? JSON.parse(r) : {}; }
        catch (e2) { return {}; }
    }
}

async function sauvegarderEtiquettesAgenda() {
    try {
        const db = await ouvrirDB();
        await new Promise((res, rej) => {
            const tx = db.transaction(MAGASIN, 'readwrite');
            tx.objectStore(MAGASIN).put(etiquettesAgenda, CLE_ETIQUETTES_AGENDA);
            tx.oncomplete = res;
            tx.onerror = () => rej(tx.error);
        });
    } catch (e) {
        try { localStorage.setItem('memo_agenda_etiq_v1', JSON.stringify(etiquettesAgenda)); } catch (e2) {}
    }
}

const COULEURS_MATIERES_AGENDA = {
    'Anglais':{ bg:'#d1eaff', txt:'#0055aa', puce:'#007AFF' },
    'Histoire-Géo-EMC':{ bg:'#ffe4cc', txt:'#a04800', puce:'#FF9500' },
    'Maths':{ bg:'#e0d4ff', txt:'#5500cc', puce:'#9B59B6' },
    'SVT':{ bg:'#d4f5dd', txt:'#1a6e30', puce:'#2ecc71' },
    'Espagnol':{ bg:'#ffd6d6', txt:'#cc0000', puce:'#FF3B30' },
    'Latin':{ bg:'#f5e8c8', txt:'#7a5500', puce:'#e67e22' },
    'Français':{ bg:'#ffeef5', txt:'#880044', puce:'#e91e63' },
    'Sciences physiques':{ bg:'#e8f0fe', txt:'#1a5276', puce:'#3498db' },
    'EMI':{ bg:'#e8f5e9', txt:'#1b5e20', puce:'#4caf50' },
    'Sciences':{ bg:'#e0f7fa', txt:'#006064', puce:'#00bcd4' },
    'Éducation musicale':{ bg:'#fce4ec', txt:'#880e4f', puce:'#e91e63' },
    'Arts plastiques':{ bg:'#fff3e0', txt:'#e65100', puce:'#ff9800' },
};

function couleurEtiquette(matiere) {
    return COULEURS_MATIERES_AGENDA[matiere] || { bg:'#e8e8e8', txt:'#555', puce:'#888' };
}

/* -- Injection auto depuis les objectifs d'évaluation -- */
function calculerEtiquettesAuto() {
    const auto = {};
    const today = dateStr(new Date());
    // Révisions dues (par matière)
    supports.forEach(s => {
        const iterer = (nextDue) => {
            if (!nextDue) return;
            const j = nextDue <= today ? today : nextDue;
            if (!auto[j]) auto[j] = [];
            const existant = auto[j].find(e => e.matiere === s.matiere && e.texte.startsWith('Révision'));
            if (!existant) auto[j].push({ auto: true, matiere: s.matiere, texte: 'Révision', puce: couleurEtiquette(s.matiere).puce });
        };
        if (s.type === 'texte') {
            (s.cartes || []).forEach((c, i) => { const e = s.etat && s.etat[i]; if (e) iterer(e.nextDue); });
        } else {
            (s.pages || []).forEach((page, pi) => {
                page.zones.forEach((z, zi) => { const e = s.etat && s.etat[pi + '_' + zi]; if (e) iterer(e.nextDue); });
            });
        }
    });
    // Objectifs d'évaluation → étiquettes auto
    objectifs.forEach(obj => {
        if (obj.dateEval) {
            if (!auto[obj.dateEval]) auto[obj.dateEval] = [];
            auto[obj.dateEval].push({ auto: true, matiere: 'Éval', texte: '🎯 ' + obj.titre, puce: '#FF3B30' });
        }
        (obj.joursPlanning || []).forEach(j => {
            if (!auto[j]) auto[j] = [];
            auto[j].push({ auto: true, matiere: obj.titre.split(' ')[0], texte: '📚 ' + obj.titre, puce: '#FF9500' });
        });
    });
    return auto;
}

let agendaEditionEtat = { ds: null, idx: null, ajout: false };

function rendreAgenda() {
    const grille = document.getElementById('agendaGrille');
    const joursLabels = document.getElementById('agendaJoursLabels');
    const titrePeriode = document.getElementById('agendaTitrePeriode');
    if (!grille) return;

    const JOURS = ['Lun','Mar','Mer','Jeu','Ven','Sam','Dim'];
    const MOIS_NOMS = ['Janvier','Février','Mars','Avril','Mai','Juin','Juillet','Août','Septembre','Octobre','Novembre','Décembre'];
    const today = dateStr(new Date());
    const etiqAuto = calculerEtiquettesAuto();

    // Pills de vue
    document.getElementById('pillSemaine').classList.toggle('actif', agendaVue === 'semaine');
    document.getElementById('pillMois').classList.toggle('actif', agendaVue === 'mois');

    let jours = [];
    if (agendaVue === 'semaine') {
        const lundi = new Date(agendaDateRef);
        const js = lundi.getDay() === 0 ? 6 : lundi.getDay() - 1;
        lundi.setDate(lundi.getDate() - js);
        titrePeriode.textContent = 'Semaine du ' + lundi.getDate() + ' ' + MOIS_NOMS[lundi.getMonth()];
        for (let i = 0; i < 7; i++) {
            const d = new Date(lundi); d.setDate(lundi.getDate() + i);
            jours.push({ date: d, hors: false });
        }
    } else {
        const annee = agendaDateRef.getFullYear(), mois = agendaDateRef.getMonth();
        titrePeriode.textContent = MOIS_NOMS[mois] + ' ' + annee;
        const premier = new Date(annee, mois, 1);
        const js = premier.getDay() === 0 ? 6 : premier.getDay() - 1;
        premier.setDate(premier.getDate() - js);
        for (let i = 0; i < 42; i++) {
            const d = new Date(premier); d.setDate(premier.getDate() + i);
            jours.push({ date: d, hors: d.getMonth() !== mois });
        }
    }

    joursLabels.innerHTML = JOURS.map(j => `<div class="agenda-jour-label">${j}</div>`).join('');
    grille.innerHTML = '';

    jours.forEach(({ date, hors }) => {
        const ds = dateStr(date);
        const estAjd = ds === today;
        const estSel = agendaJourSelectionne === ds;
        const cell = document.createElement('div');
        cell.className = 'agenda-jour-cell' + (estAjd ? ' aujourd-hui' : '') + (hors ? ' hors-mois' : '') + (estSel ? ' selectionne' : '');
        const numDiv = document.createElement('div');
        numDiv.className = 'agenda-num-jour' + (estAjd ? ' ajd' : '');
        numDiv.textContent = date.getDate();
        cell.appendChild(numDiv);

        // Étiquettes auto (issues du calcul)
        const autoJour = etiqAuto[ds] || [];
        autoJour.forEach(e => {
            const div = creerEtiqDOM(e, null);
            cell.appendChild(div);
        });

        // Étiquettes manuelles (stockées)
        const manuelles = etiquettesAgenda[ds] || [];
        manuelles.forEach((e, i) => {
            const div = creerEtiqDOM(e, i, ds);
            cell.appendChild(div);
        });

        cell.addEventListener('click', () => {
            agendaJourSelectionne = ds;
            agendaEditionEtat = { ds, idx: null, ajout: false };
            rendreAgenda();
            afficherDetailJour(ds);
        });
        grille.appendChild(cell);
    });

    if (agendaJourSelectionne) afficherDetailJour(agendaJourSelectionne);
    rendreObjectifs();
}

function creerEtiqDOM(e, idx, ds) {
    const couleur = e.puce ? e.puce : couleurEtiquette(e.matiere).puce;
    const bgBadge = couleurEtiquette(e.matiere).bg;
    const txtBadge = couleurEtiquette(e.matiere).txt;
    const div = document.createElement('div');
    div.className = 'agenda-etiq' + (e.faite ? ' faite' : '');
    div.innerHTML = `<div class="agenda-etiq-puce" style="background:${couleur}"></div>
        <span class="agenda-etiq-badge" style="background:${bgBadge};color:${txtBadge};">${e.matiere || ''}</span>
        <span class="agenda-etiq-txt">${echapperHtml(e.texte)}</span>`;
    if (idx !== null && ds) {
        div.style.cursor = 'pointer';
        div.addEventListener('click', (ev) => {
            ev.stopPropagation();
            agendaJourSelectionne = ds;
            agendaEditionEtat = { ds, idx, ajout: false };
            rendreAgenda();
            afficherDetailJour(ds);
        });
    }
    return div;
}

let agendaDetailJourActuel = null;

function afficherDetailJour(ds) {
    const panel = document.getElementById('agendaDetailPanel');
    const dateEl = document.getElementById('agendaDetailDate');
    const contenu = document.getElementById('agendaDetailContenu');
    if (!panel) return;
    agendaDetailJourActuel = ds;

    const dateObj = new Date(ds + 'T00:00:00');
    const MOIS = ['janvier','février','mars','avril','mai','juin','juillet','août','septembre','octobre','novembre','décembre'];
    dateEl.textContent = dateObj.getDate() + ' ' + MOIS[dateObj.getMonth()] + ' ' + dateObj.getFullYear();

    const manuelles = etiquettesAgenda[ds] || [];
    const autoJ = calculerEtiquettesAuto()[ds] || [];
    const toutes = [...autoJ.map(e => ({ ...e, manuel: false })), ...manuelles.map((e, i) => ({ ...e, manuel: true, idx: i }))];

    contenu.innerHTML = '';
    if (toutes.length === 0) {
        contenu.innerHTML = '<div style="font-size:13px;color:var(--gris-texte);padding:6px 0;">Aucune révision prévue ce jour.</div>';
    } else {
        toutes.forEach(e => {
            const couleur = e.puce || couleurEtiquette(e.matiere || '').puce;
            const bgBadge = couleurEtiquette(e.matiere || '').bg;
            const txtBadge = couleurEtiquette(e.matiere || '').txt;

            // Mode édition ?
            if (e.manuel && agendaEditionEtat.ds === ds && agendaEditionEtat.idx === e.idx && !agendaEditionEtat.ajout) {
                const wrap = document.createElement('div');
                wrap.className = 'agenda-edit-wrap';
                wrap.innerHTML = `<div style="font-size:10px;color:var(--gris-texte);margin-bottom:4px;">${e.matiere}</div>
                    <input type="text" id="agendaEditInput" value="${echapperHtml(e.texte)}" style="width:100%;border:none;background:transparent;font-size:13px;color:var(--texte);font-family:inherit;outline:none;">
                    <div class="agenda-edit-actions">
                        <button class="btn-ok-small" onclick="validerEditionEtiquette('${ds}',${e.idx})">OK</button>
                        <button class="btn-cancel-small" onclick="annulerEditionEtiquette()">Annuler</button>
                        <button class="btn-delete-small" onclick="supprimerEtiquette('${ds}',${e.idx})">Supprimer</button>
                    </div>`;
                contenu.appendChild(wrap);
                setTimeout(() => { const inp = document.getElementById('agendaEditInput'); if (inp) inp.focus(); }, 30);
                return;
            }

            const row = document.createElement('div');
            row.className = 'agenda-detail-item';
            const check = document.createElement('div');
            check.className = 'agenda-check' + (e.faite ? ' fait' : '');
            check.innerHTML = e.faite ? '✓' : '';
            if (e.manuel) {
                check.addEventListener('click', () => { cocherEtiquette(ds, e.idx); });
            }
            const badge = document.createElement('span');
            badge.className = 'agenda-detail-badge';
            badge.style.background = bgBadge;
            badge.style.color = txtBadge;
            badge.textContent = e.matiere || 'Auto';
            const txt = document.createElement('span');
            txt.className = 'agenda-detail-txt' + (e.faite ? ' faite' : '');
            txt.textContent = e.texte;
            row.appendChild(check);
            row.appendChild(badge);
            row.appendChild(txt);
            if (e.manuel) {
                const btnEdit = document.createElement('button');
                btnEdit.className = 'agenda-detail-edit';
                btnEdit.textContent = '✏️';
                btnEdit.addEventListener('click', () => {
                    agendaEditionEtat = { ds, idx: e.idx, ajout: false };
                    afficherDetailJour(ds);
                });
                row.appendChild(btnEdit);
            }
            contenu.appendChild(row);
        });
    }

    // Mode ajout ?
    if (agendaEditionEtat.ds === ds && agendaEditionEtat.ajout) {
        const wrap = document.createElement('div');
        wrap.className = 'agenda-edit-wrap';
        wrap.innerHTML = `<div style="font-size:10px;color:var(--gris-texte);margin-bottom:4px;">Nouvelle étiquette</div>
            <input type="text" id="agendaAjoutInput" placeholder="Ex : Histoire-Géo · J1" style="width:100%;border:none;background:transparent;font-size:13px;color:var(--texte);font-family:inherit;outline:none;">
            <div class="agenda-edit-actions">
                <button class="btn-ok-small" onclick="validerAjoutEtiquette('${ds}')">Ajouter</button>
                <button class="btn-cancel-small" onclick="annulerEditionEtiquette()">Annuler</button>
            </div>`;
        contenu.appendChild(wrap);
        setTimeout(() => { const inp = document.getElementById('agendaAjoutInput'); if (inp) inp.focus(); }, 30);
    }
    panel.style.display = '';
}

function ajouterEtiquetteJour() {
    if (!agendaDetailJourActuel) return;
    agendaEditionEtat = { ds: agendaDetailJourActuel, idx: null, ajout: true };
    afficherDetailJour(agendaDetailJourActuel);
}

async function validerAjoutEtiquette(ds) {
    const inp = document.getElementById('agendaAjoutInput');
    if (!inp || !inp.value.trim()) { annulerEditionEtiquette(); return; }
    if (!etiquettesAgenda[ds]) etiquettesAgenda[ds] = [];
    // Détection de la matière depuis le texte (pattern "Matière · ...")
    let matiere = 'Autre', texte = inp.value.trim();
    const parts = texte.split('·');
    if (parts.length >= 2) { matiere = parts[0].trim(); texte = parts.slice(1).join('·').trim(); }
    const couleur = couleurEtiquette(matiere);
    etiquettesAgenda[ds].push({ id: genererId(), matiere, texte: inp.value.trim(), puce: couleur.puce, faite: false });
    agendaEditionEtat = { ds, idx: null, ajout: false };
    await sauvegarderEtiquettesAgenda();
    rendreAgenda();
    afficherDetailJour(ds);
}

async function validerEditionEtiquette(ds, idx) {
    const inp = document.getElementById('agendaEditInput');
    if (!inp) return;
    if (etiquettesAgenda[ds] && etiquettesAgenda[ds][idx]) {
        etiquettesAgenda[ds][idx].texte = inp.value.trim();
    }
    agendaEditionEtat = { ds, idx: null, ajout: false };
    await sauvegarderEtiquettesAgenda();
    rendreAgenda();
    afficherDetailJour(ds);
}

async function supprimerEtiquette(ds, idx) {
    if (etiquettesAgenda[ds]) etiquettesAgenda[ds].splice(idx, 1);
    agendaEditionEtat = { ds, idx: null, ajout: false };
    await sauvegarderEtiquettesAgenda();
    rendreAgenda();
    afficherDetailJour(ds);
}

async function cocherEtiquette(ds, idx) {
    if (etiquettesAgenda[ds] && etiquettesAgenda[ds][idx]) {
        etiquettesAgenda[ds][idx].faite = !etiquettesAgenda[ds][idx].faite;
        await sauvegarderEtiquettesAgenda();
        rendreAgenda();
        afficherDetailJour(ds);
    }
}

function annulerEditionEtiquette() {
    agendaEditionEtat = { ds: agendaDetailJourActuel, idx: null, ajout: false };
    afficherDetailJour(agendaDetailJourActuel);
}

/* -- Objectifs d'évaluation -- */
function ouvrirModalObjectif() {
    document.getElementById('champTitreObjectif').value = '';
    document.getElementById('champMatiereObjectif').value = '';
    document.getElementById('champDateObjectif').value = '';
    document.getElementById('champJoursObjectif').value = '1, 3, 7, 14';
    document.getElementById('apercuJoursObjectif').textContent = '';
    const liste = document.getElementById('listeSupportsObjectif');
    liste.innerHTML = supports.length === 0
        ? '<div style="font-size:12px;color:var(--gris-texte);">Aucune fiche disponible.</div>'
        : supports.map(s => `
        <div class="case-support-objectif">
            <input type="checkbox" value="${s.id}" id="cb-${s.id}">
            <label for="cb-${s.id}" style="cursor:pointer;font-size:13px;">${ICONES_MATIERES[s.matiere] || '📦'} ${echapperHtml(s.nom)}</label>
        </div>
    `).join('');
    document.getElementById('modalObjectif').classList.add('ouverte');
}

function fermerModalObjectif() { document.getElementById('modalObjectif').classList.remove('ouverte'); }

function parseJours(valeur) {
    return valeur.split(',').map(v => parseInt(v.trim(), 10)).filter(n => !isNaN(n) && n > 0).sort((a, b) => b - a);
}

function majJoursPlanningSuggeres() {
    const dateEval = document.getElementById('champDateObjectif').value;
    const joursValeur = document.getElementById('champJoursObjectif').value;
    const apercuEl = document.getElementById('apercuJoursObjectif');
    if (!dateEval) { apercuEl.textContent = ''; return; }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const evalDate = new Date(dateEval + 'T00:00:00');
    const MOIS = ['jan','fév','mars','avr','mai','juin','juil','août','sep','oct','nov','déc'];
    const joursNbr = parseJours(joursValeur);
    const dates = joursNbr.map(n => {
        const d = new Date(evalDate);
        d.setDate(d.getDate() - n);
        return { n, d, valide: d > today };
    });
    if (!dates.length) { apercuEl.textContent = 'Aucun jour valide.'; return; }
    apercuEl.textContent = 'Révisions le : ' + dates.filter(x => x.valide).map(x => x.d.getDate() + ' ' + MOIS[x.d.getMonth()]).join(', ') + (dates.some(x => !x.valide) ? ' (certaines dates sont passées)' : '');
}

function calculerJoursPlanning(dateEval, joursNbr) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const evalDate = new Date(dateEval + 'T00:00:00');
    const jours = [];
    joursNbr.forEach(n => {
        const d = new Date(evalDate);
        d.setDate(d.getDate() - n);
        if (d > today) jours.push(dateStr(d));
    });
    return jours;
}

function validerObjectif() {
    const titre = document.getElementById('champTitreObjectif').value.trim();
    const dateEval = document.getElementById('champDateObjectif').value;
    if (!titre) { alert('Donne un titre à cet objectif.'); return; }
    if (!dateEval) { alert('Choisis une date d\'évaluation.'); return; }
    const matiere = document.getElementById('champMatiereObjectif').value;
    const joursNbr = parseJours(document.getElementById('champJoursObjectif').value);
    if (!joursNbr.length) { alert('Saisis au moins un nombre de jours (ex : 1, 3, 7).'); return; }
    const idsCoches = Array.from(document.querySelectorAll('#listeSupportsObjectif input:checked')).map(c => c.value);
    const joursPlanning = calculerJoursPlanning(dateEval, joursNbr);
    objectifs.push({
        id: genererId(),
        titre: titre,
        matiere: matiere,
        dateEval: dateEval,
        supportIds: idsCoches,
        joursNbr: joursNbr,
        joursPlanning: joursPlanning,
        creeLe: Date.now()
    });
    sauvegarderObjectifs();
    fermerModalObjectif();
    rendreAgenda();
}

function supprimerObjectif(id) {
    if (!confirm('Supprimer cet objectif ?')) return;
    objectifs = objectifs.filter(o => o.id !== id);
    sauvegarderObjectifs();
    rendreAgenda();
}

function rendreObjectifs() {
    const liste = document.getElementById('listeObjectifs');
    if (!liste) return;
    if (objectifs.length === 0) {
        liste.innerHTML = '<div style="font-size:13px; color:var(--gris-texte);">Aucune évaluation pour l\'instant.</div>';
        return;
    }
    const MOIS = ['jan.','fév.','mars','avr.','mai','juin','juil.','août','sep.','oct.','nov.','déc.'];
    liste.innerHTML = objectifs.map(obj => {
        const evalDate = new Date(obj.dateEval + 'T00:00:00');
        const joursLabel = (obj.joursPlanning || []).map(j => {
            const d = new Date(j + 'T00:00:00');
            return d.getDate() + ' ' + MOIS[d.getMonth()];
        }).join(', ');
        const matiereLabel = obj.matiere ? (ICONES_MATIERES[obj.matiere] || '📦') + ' ' + obj.matiere : '';
        return `
        <div class="objectif-card">
            <div style="font-size:20px;">🎯</div>
            <div class="objectif-info">
                <div class="titre">${echapperHtml(obj.titre)}${matiereLabel ? ' <span style="font-size:11px;font-weight:400;color:var(--gris-texte);">— ' + matiereLabel + '</span>' : ''}</div>
                <div class="dates">Évaluation le ${evalDate.getDate()} ${MOIS[evalDate.getMonth()]} ${evalDate.getFullYear()}</div>
                ${joursLabel ? '<div class="planning-tag">📚 Révisions planifiées : ' + joursLabel + '</div>' : '<div style="font-size:11px;color:var(--gris-texte);">Aucune révision planifiée (dates passées ou non définies)</div>'}
            </div>
            <button class="icon-btn danger" onclick="supprimerObjectif('${obj.id}')">🗑</button>
        </div>`;
    }).join('');
}

/* ================================================================
   RÉVISION FLASHCARDS — une carte à la fois
   ================================================================ */

let flashSession = []; // [{ support, idx }]
let flashIndex = 0;
let modeRevisionFlash = 'reveler'; // 'reveler' | 'lettres' | 'saisie'
let lettresDecoilees = 0;
let lettresTimer = null;
let flashRevele = false;
let flashConfianceChoisie = null; // 'ne-sais-pas' | 'pas-sur' | 'sur'
let flashResultats = { maitrise: 0, satisfaisant: 0, fragile: 0, insuffisant: 0 };
// Point 4 — délai de réflexion avant de pouvoir révéler la réponse.
let flashItemsDejaVus = new WeakSet(); // items déjà affichés cette session (ex. carte ratée réinjectée)
let revelationBloquee = false;
let delaiReflexionTimer = null;

// Cartes réversibles : la même carte peut être révisée dans les deux sens
// (question → réponse ET réponse → question). Chaque sens a sa propre
// progression SM-2, stockée sous une clé distincte dans le même objet
// `etat` (ex. carte 0 normale = clé "0", carte 0 en sens inverse = "0_inv") —
// comme les zones masquées utilisent déjà des clés composées ("page_zone").
function cleEtatItem(item) {
    return item.inverse ? (item.idx + '_inv') : item.idx;
}

// Construit la version "à afficher" d'une carte selon le sens de révision.
// Centralisé ici pour éviter qu'une fonction oublie l'inversion et réaffiche
// c.question/c.reponse bruts par erreur (bug déjà arrivé une fois : la
// réponse et la question affichaient alors le même texte en sens inverse).
function construireQA(item) {
    const c = item.support.cartes[item.idx];
    return item.inverse
        ? { question: c.reponse, reponse: c.question, questionAudio: c.reponseAudio, reponseAudio: c.questionAudio, questionImage: null, exemple: c.exemple, exempleAudio: c.exempleAudio }
        : c;
}

function construireVueRevisionCarte(paires) {
    paires.forEach(item => {
        if (!item.support.etat) item.support.etat = {};
        const cle = cleEtatItem(item);
        if (!item.support.etat[cle]) {
            item.support.etat[cle] = { box: 1, nextDue: todayStr(), indicePerso: '', autoExplication: '' };
        }
    });
    flashSession = melangerTableau([...paires]);
    flashIndex = 0;
    flashRevele = false;
    flashConfianceChoisie = null;
    flashResultats = { maitrise: 0, satisfaisant: 0, fragile: 0, insuffisant: 0 };
    flashItemsDejaVus = new WeakSet();
    document.getElementById('bandeauFeedback').style.display = 'none';
    document.getElementById('carteFlashcard').style.display = '';
    document.getElementById('finSession').style.display = 'none';
    afficherCarteFlash();
}

function melangerTableau(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
}

function afficherCarteFlash() {
    if (!flashSession.length) return;
    flashRevele = false;
    flashConfianceChoisie = null;
    lettresDecoilees = 0;
    if (lettresTimer) { clearInterval(lettresTimer); lettresTimer = null; }

    // Progression
    const pct = Math.round((flashIndex / flashSession.length) * 100);
    document.getElementById('barreProgressionFlash').style.width = pct + '%';
    document.getElementById('compteurFlash').textContent = (flashIndex + 1) + ' / ' + flashSession.length;

    const item = flashSession[flashIndex % flashSession.length];
    const support = item.support;
    const c = support.cartes[item.idx];
    // En sens inverse, la réponse devient la question posée et inversement —
    // même carte, même contenu, juste la direction qui change.
    const qa = construireQA(item);
    const etat = support.etat[cleEtatItem(item)];

    // Point 4 — délai de réflexion de 2s avant de pouvoir révéler, sauf si
    // cette carte a déjà été vue plus tôt dans la session (ex. carte ratée
    // réinjectée par l'option "Représenter les cartes ratées").
    const dejaVueCetteSession = flashItemsDejaVus.has(item);
    flashItemsDejaVus.add(item);
    gererDelaiReflexion(!dejaVueCetteSession);

    // Badge matière : la couleur vient de la même palette que les tuiles de
    // "Mes fiches" (GRADIENTS_MATIERES), appliquée via des variables CSS à la
    // carte question et à la carte réponse (bande du haut, pastille, teinte).
    appliquerCouleurMatiere((GRADIENTS_MATIERES[support.matiere] || GRADIENTS_MATIERES['Autre'])[0]);
    const badge = document.getElementById('badgeMatiereFlash');
    // Rappel visuel discret quand la carte est révisée en sens inverse, pour
    // que l'élève comprenne pourquoi la question habituelle est devenue la
    // réponse à trouver.
    badge.textContent = (item.inverse ? '🔁 ' : '') + (support.matiere || 'Autre');

    // Question
    ecrireTexteRiche(document.getElementById('questionFlash'), qa.question || '');
    ajusterTailleTexteCarte(document.getElementById('questionFlash'), qa.question);

    // Image question (pas de sens en mode inversé : l'image reste liée à la
    // question d'origine, pas à la réponse).
    const imgEl = document.getElementById('imageFlash');
    const imgSrc = item.inverse ? '' : (c.questionImage || c.image || '');
    if (imgSrc) { imgEl.src = imgSrc; imgEl.style.display = ''; }
    else imgEl.style.display = 'none';

    // Bouton audio central — uniquement s'il existe un vrai enregistrement
    // pour cette question (plus de repli sur une voix de synthèse robotique).
    const btnAQ = document.getElementById('btnAudioQuestion');
    if (qa.questionAudio) {
        btnAQ.style.display = '';
        btnAQ.onclick = () => jouerAudioFlash(qa.questionAudio);
    } else {
        btnAQ.style.display = 'none';
        btnAQ.onclick = null;
    }

    document.getElementById('zoneConfiance').style.display = '';
    document.querySelectorAll('.conf-btn').forEach(b => b.classList.remove('selected'));

    // Réinitialiser zone réponse
    document.getElementById('zoneReponseFlash').style.display = 'none';
    document.getElementById('reponseFlash').style.display = 'none';
    ecrireTexteRiche(document.getElementById('reponseFlash'), qa.reponse || '');
    ajusterTailleTexteCarte(document.getElementById('reponseFlash'), qa.reponse);
    document.getElementById('lettresFlash').style.display = 'none';
    document.getElementById('saisieFLashWrap').style.display = 'none';
    document.getElementById('exempleFlash').style.display = 'none';
    afficherTexteOuAudio('exempleFlash', c.exemple ? '« ' + c.exemple + ' »' : '', c.exempleAudio);
    document.getElementById('zoneConfirmation').style.display = 'none';

    // Réponse audio — affiché seulement lors de la révélation (voir
    // finirRevelationFlash), et seulement s'il existe un vrai enregistrement.
    const btnAR = document.getElementById('btnAudioReponse');
    btnAR.style.display = 'none';
    btnAR.onclick = qa.reponseAudio ? () => jouerAudioFlash(qa.reponseAudio) : null;

    // Indice (celui saisi à la création de la fiche)
    // En sens inversé, l'indice du prof (écrit pour le sens normal) pourrait
    // donner la réponse : on ne l'affiche pas. L'indice personnel, lui, est
    // propre à chaque sens (clé "_inv").
    const indiceProf = item.inverse ? '' : (c.indice || '');
    const indiceProfAudio = item.inverse ? null : c.indiceAudio;
    afficherTexteOuAudio('indiceProfFlash', indiceProf ? '💡 ' + indiceProf : (indiceProfAudio ? '💡' : ''), indiceProfAudio);
    const champIndicePerso = document.getElementById('indicePersoFlash');
    champIndicePerso.value = etat ? (etat.indicePerso || '') : '';
    // Enregistrement immédiat à la saisie : avant ce correctif, l'indice
    // personnel n'était sauvegardé qu'au moment d'évaluer la carte — si
    // l'élève quittait la session (ou fermait l'app) juste après avoir tapé
    // son indice sans aller au bout de l'évaluation, tout était perdu sans
    // aucun avertissement. Écouteur posé une seule fois (dataset.listenerInit),
    // il retrouve à chaque frappe la carte réellement affichée à cet instant.
    if (!champIndicePerso.dataset.listenerInit) {
        champIndicePerso.dataset.listenerInit = '1';
        champIndicePerso.addEventListener('input', () => {
            // Ne PAS utiliser la variable "c" fermée par ce bloc : cet écouteur
            // n'est posé qu'une seule fois (guard listenerInit ci-dessus), donc
            // sa fermeture garderait à jamais la toute première carte affichée.
            // On retrouve ici la vraie carte courante à l'instant de la frappe.
            const itemCourant = flashSession[flashIndex % flashSession.length];
            if (!itemCourant) return;
            const carteCourante = itemCourant.support.cartes[itemCourant.idx];
            const cle = cleEtatItem(itemCourant);
            if (!itemCourant.support.etat[cle]) {
                itemCourant.support.etat[cle] = { box: 1, nextDue: todayStr(), indicePerso: '', autoExplication: '' };
            }
            itemCourant.support.etat[cle].indicePerso = champIndicePerso.value;
            sauvegarderSupportsDifferee();
            majBoutonIndiceFlash(itemCourant.inverse ? {} : carteCourante, itemCourant.support.etat[cle]);
        });
    }
    document.getElementById('carteFlashcard').classList.remove('indice-ouvert', 'correcte', 'incorrecte', 'revelee');
    // Charger l'audio de l'indice perso si existant
    majUIIndiceAudio(etat && etat.indicePersoAudio ? etat.indicePersoAudio : null);
    majBoutonIndiceFlash(item.inverse ? {} : c, etat);

    animerEntree(document.getElementById('carteFlashcard'), 'anim-entree');
    animerEntree(document.getElementById('zoneConfiance'), 'anim-entree');

    // Mode saisie : pas de confiance, directement la saisie
    if (modeRevisionFlash === 'saisie') {
        document.getElementById('zoneConfiance').style.display = 'none';
        document.getElementById('zoneReponseFlash').style.display = '';
        document.getElementById('saisieFLashWrap').style.display = '';
        document.getElementById('saisieFlash').value = '';
        document.getElementById('feedbackSaisie').textContent = '';
        setTimeout(() => document.getElementById('saisieFlash').focus(), 100);
    }
}

// Point 4 — active/désactive le délai de réflexion avant révélation.
function gererDelaiReflexion(appliquerDelai) {
    clearTimeout(delaiReflexionTimer);
    const btn = document.querySelector('.btn-voir-reponse');
    const texte = document.getElementById('texteReflexion');
    if (appliquerDelai) {
        revelationBloquee = true;
        if (btn) {
            btn.disabled = true;
            // Relance l'animation de la barre (2 s, comme le délai) à chaque carte
            btn.classList.remove('reflexion');
            void btn.offsetWidth;
            btn.classList.add('reflexion');
        }
        if (texte) { texte.style.display = ''; texte.style.opacity = '1'; }
        delaiReflexionTimer = setTimeout(() => {
            revelationBloquee = false;
            if (btn) { btn.disabled = false; btn.classList.remove('reflexion'); }
            if (texte) {
                texte.style.opacity = '0';
                setTimeout(() => { texte.style.display = 'none'; }, 300);
            }
        }, 2000);
    } else {
        revelationBloquee = false;
        if (btn) { btn.disabled = false; btn.classList.remove('reflexion'); }
        if (texte) { texte.style.display = 'none'; texte.style.opacity = '0'; }
    }
}

function voirReponseFlash() {
    if (revelationBloquee) return;
    haptic('select');
    finirRevelationFlash();
}

// Tap n'importe où sur la carte question = révéler la réponse (comme Anki),
// en plus du bouton "Voir la réponse" qui reste disponible.
function tapCarteFlash(ev) {
    // Ignore les taps sur les contrôles internes (indice, audio, champ perso...)
    if (ev.target.closest('#zoneIndiceFlash, #btnAudioQuestion')) return;
    if (flashRevele || modeRevisionFlash === 'saisie') return;
    voirReponseFlash();
}

// Gardé pour compatibilité avec les modes lettres/saisie
function choisirConfiance(valeur, bouton) {
    voirReponseFlash();
}

function revelerCarteFlash() {
    if (flashRevele) return;
    const item = flashSession[flashIndex % flashSession.length];
    const c = item.support.cartes[item.idx];
    if (modeRevisionFlash === 'saisie') return;
    if (modeRevisionFlash === 'lettres') {
        const reponse = (item.inverse ? c.question : c.reponse) || '';
        lettresDecoilees++;
        const affichage = reponse.split('').map((ch, i) =>
            i < lettresDecoilees ? ch : (ch === ' ' ? ' ' : '_')
        ).join('');
        document.getElementById('lettresFlash').textContent = affichage;
        document.getElementById('lettresFlash').style.display = '';
        document.getElementById('zoneReponseFlash').style.display = '';
        document.getElementById('zoneConfiance').style.display = 'none';
        if (lettresDecoilees >= reponse.length) finirRevelationFlash();
        return;
    }
    finirRevelationFlash();
}

function jouerAudioFlash(src) {
    const audio = new Audio(src);
    audio.play().catch(() => {});
}

// Affiche un texte, et/ou un petit bouton 🔊 si un clip audio a été enregistré
// pour ce champ (ex./indice enregistrés à la voix sans avoir été tapés).
// Sans ça, un exemple ou un indice uniquement enregistré en audio semblait
// "ne pas apparaître" pendant la révision.
function afficherTexteOuAudio(idEl, texte, audioSrc) {
    const el = document.getElementById(idEl);
    // Le texte vit dans son propre <span> : le rendu des formules, qui peut
    // arriver après coup, ne doit pas effacer le petit bouton 🔊.
    el.textContent = '';
    const zoneTexte = document.createElement('span');
    el.appendChild(zoneTexte);
    ecrireTexteRiche(zoneTexte, texte);
    if (audioSrc) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-audio-inline';
        btn.textContent = '🔊';
        btn.onclick = (ev) => { ev.stopPropagation(); jouerAudioFlash(audioSrc); };
        el.appendChild(btn);
    }
}

function finirRevelationFlash() {
    flashRevele = true;
    document.getElementById('carteFlashcard').classList.add('revelee');
    const item = flashSession[flashIndex % flashSession.length];
    // qa (et non c) : en sens inverse, la réponse à révéler est la question
    // d'origine de la carte — sans passer par qa ici, cette fonction
    // réaffichait par erreur le même texte que la question déjà affichée.
    const qa = construireQA(item);

    document.getElementById('zoneConfiance').style.display = 'none';
    document.getElementById('zoneReponseFlash').style.display = '';
    animerEntree(document.getElementById('zoneReponseFlash'), 'anim-entree');

    const repEl = document.getElementById('reponseFlash');
    ecrireTexteRiche(repEl, qa.reponse || '');
    ajusterTailleTexteCarte(repEl, qa.reponse);
    repEl.style.display = '';

    if (qa.exemple || qa.exempleAudio) document.getElementById('exempleFlash').style.display = '';
    // Bouton "Écouter la réponse" : seulement s'il existe un vrai
    // enregistrement (plus de repli sur une voix de synthèse).
    document.getElementById('btnAudioReponse').style.display = qa.reponseAudio ? '' : 'none';
    if (qa.reponseAudio) jouerAudioFlash(qa.reponseAudio);

    document.getElementById('texteConfirmation').textContent = "Tu savais ?";
    majEcheancesEvaluation(item);
    document.getElementById('zoneConfirmation').style.display = '';
    // Les boutons d'évaluation doivent rester sous la main : si la réponse est
    // longue et les pousse sous la ligne de flottaison, on fait défiler la page
    // jusqu'à eux (une fois la petite animation d'apparition terminée).
    setTimeout(() => {
        const zone = document.getElementById('zoneConfirmation');
        if (!zone || zone.getBoundingClientRect().bottom <= window.innerHeight - 90) return;
        const reduit = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        zone.scrollIntoView({ behavior: reduit ? 'auto' : 'smooth', block: 'end' });
    }, 380);
}

function evaluerFlash(resultat) {
    if (!flashRevele && modeRevisionFlash !== 'saisie') return;
    const item = flashSession[flashIndex % flashSession.length];
    const cleEtat = cleEtatItem(item);
    if (!item.support.etat[cleEtat]) {
        item.support.etat[cleEtat] = { box: 1, nextDue: todayStr(), indicePerso: '', autoExplication: '' };
    }
    const etat = item.support.etat[cleEtat];
    etat.indicePerso = document.getElementById('indicePersoFlash').value;
    // Arrêter un enregistrement en cours si l'élève valide sans avoir arrêté
    if (indiceEnregistrement) arreterEnrIndicePerso();
    const bon = resultat === 'satisfaisant' || resultat === 'maitrise' || resultat === 'oui';
    const moyen = resultat === 'fragile' || resultat === 'moyen';
    majEchecsConsecutifs(etat, bon || moyen);
    majDifficultesConsecutives(etat, bon);
    // Qualité SM-2 : maîtrise=5, satisfaisant=4, fragile=2, insuffisant=0
    const qualite = (resultat === 'maitrise') ? 5
                  : (resultat === 'satisfaisant' || resultat === 'oui') ? 4
                  : (resultat === 'fragile' || resultat === 'moyen') ? 2
                  : 0;
    // SM-2 tourne toujours — "Statistiques" contrôle seulement ce qui est affiché
    appliquerSM2(etat, qualite);
    sauvegarderSupports();
    if (resultat === 'maitrise') { flashResultats.maitrise++; haptic('success'); }
    else if (resultat === 'satisfaisant' || resultat === 'oui') { flashResultats.satisfaisant++; haptic('select'); }
    else if (resultat === 'fragile' || resultat === 'moyen') { flashResultats.fragile++; haptic('light'); }
    else { flashResultats.insuffisant++; haptic('error'); }
    const bandeau = document.getElementById('bandeauFeedback');
    const prochainJours = etat.intervalle || INTERVALLES[etat.box - 1];
    if (resultat === 'maitrise') {
        bandeau.className = 'bandeau-feedback bon';
        ecrireTexteRiche(bandeau, '✅ Très bien ! Prochaine révision dans ' + prochainJours + ' jour' + (prochainJours > 1 ? 's' : ''));
    } else if (resultat === 'satisfaisant' || resultat === 'oui') {
        bandeau.className = 'bandeau-feedback bon';
        ecrireTexteRiche(bandeau, '✓ Bien ! Prochaine révision dans ' + prochainJours + ' jour' + (prochainJours > 1 ? 's' : ''));
    } else if (resultat === 'fragile' || resultat === 'moyen') {
        bandeau.className = 'bandeau-feedback moyen';
        ecrireTexteRiche(bandeau, '〜 Fragile — prochaine révision dans ' + prochainJours + ' jour' + (prochainJours > 1 ? 's' : ''));
    } else {
        bandeau.className = 'bandeau-feedback mauvais';
        const carteItem = item.support.cartes[item.idx];
        const reponseAttendue = item.inverse ? carteItem.question : carteItem.reponse;
        let texteBandeau = '❌ À retravailler — réponse : ' + (reponseAttendue || '');
        // Option Réglages : la carte ratée revient plus tard dans cette même
        // session (en plus de son intervalle SM-2 normal, inchangé).
        if (rejouerRateesActif()) {
            flashSession.push(item);
            texteBandeau += ' (elle revient plus tard dans cette session)';
        }
        // Le texte complet est assemblé avant d'être écrit : une réponse qui
        // contient une formule est rendue après coup et remplace l'affichage.
        ecrireTexteRiche(bandeau, texteBandeau);
    }
    bandeau.style.display = '';

    const carteEval = item.support.cartes[item.idx];
    const aUnIndice = !!((!item.inverse && (carteEval.indice || carteEval.indiceAudio)) || etat.indicePerso || etat.indicePersoAudio);
    const cleSession = item.support.id + ':' + cleEtat;
    if (doitProposerIndice(etat, aUnIndice, cleSession)) {
        // On attend la réponse de l'élève avant de passer à la carte suivante.
        proposerIndiceFlash(item, etat, cleSession);
        return;
    }
    passerCarteSuivanteFlash();
}

function passerCarteSuivanteFlash() {
    flashIndex++;
    if (flashIndex >= flashSession.length) {
        afficherFinSessionFlash();
    } else {
        afficherCarteFlash();
    }
}

let propositionIndiceFlash = null;

function proposerIndiceFlash(item, etat, cleSession) {
    propositionIndiceFlash = { etat, cleSession };
    const qa = construireQA(item);
    const rappel = document.getElementById('proposIndiceRappel');
    rappel.textContent = '';
    const q = document.createElement('div');
    q.className = 'propos-indice-question';
    ecrireTexteRiche(q, qa.question || '');
    const r = document.createElement('div');
    r.className = 'propos-indice-reponse';
    ecrireTexteRiche(r, '→ ' + (qa.reponse || ''));
    rappel.appendChild(q);
    rappel.appendChild(r);
    document.getElementById('proposIndiceChamp').value = '';
    const feuille = document.getElementById('feuilleProposIndice');
    const boite = feuille.querySelector('.feuille-indice-boite');
    feuille.style.display = 'flex';
    boite.style.animation = 'none';
    void boite.offsetWidth;
    boite.style.animation = '';
}

function fermerPropositionIndiceFlash(enregistrer) {
    if (!propositionIndiceFlash) return;
    arreterDicteeEnCours();
    const texte = document.getElementById('proposIndiceChamp').value.trim();
    if (enregistrer && texte) {
        propositionIndiceFlash.etat.indicePerso = texte;
        sauvegarderSupports();
        afficherToastMsg('💡 Indice enregistré — il t\'attend sur la carte', 2500);
    } else {
        indicesReportesSession.add(propositionIndiceFlash.cleSession);
    }
    propositionIndiceFlash = null;
    document.getElementById('feuilleProposIndice').style.display = 'none';
    passerCarteSuivanteFlash();
}

function verifierSaisieFlash() {
    const saisie = document.getElementById('saisieFlash');
    const item = flashSession[flashIndex % flashSession.length];
    const c = item.support.cartes[item.idx];
    const reponseAttendueTexte = (item.inverse ? c.question : c.reponse) || '';
    const attendue = normaliserTexteComparaison(reponseAttendueTexte);
    const entree = normaliserTexteComparaison(saisie.value);
    if (!entree) { document.getElementById('feedbackSaisie').textContent = ''; return; }
    const dist = distanceLevenshtein(entree, attendue);
    const seuil = attendue.length <= 4 ? 0 : attendue.length <= 8 ? 1 : 2;
    const fb = document.getElementById('feedbackSaisie');
    if (entree === attendue) {
        fb.textContent = '\u2705 Exact !'; fb.className = 'feedback-saisie bon';
        setTimeout(() => evaluerFlash('oui'), 700);
    } else if (dist <= seuil) {
        fb.textContent = '\U0001F7E1 Presque ! (' + reponseAttendueTexte + ')'; fb.className = 'feedback-saisie moyen';
        setTimeout(() => evaluerFlash('moyen'), 900);
    } else if (entree.length >= Math.max(3, attendue.length - 2)) {
        fb.textContent = '\u274C Réponse : ' + reponseAttendueTexte; fb.className = 'feedback-saisie mauvais';
    }
}

// Point 2 — message contextualisé de fin de session, basé sur le taux de
// maîtrise global des fiches liées au prochain contrôle (≤ 7 jours).
function calculerMessageFinSession() {
    const prochaine = trouverProchaineEvaluation();
    if (!prochaine || prochaine.diffJ > 7) return null;

    const supportsLies = (prochaine.supportIds && prochaine.supportIds.length)
        ? supports.filter(s => prochaine.supportIds.includes(s.id))
        : [];
    if (!supportsLies.length) return null;

    let maitrisees = 0, total = 0;
    supportsLies.forEach(s => {
        const p = calculerProgression(s);
        maitrisees += p.maitrisees;
        total += p.total;
    });
    if (total === 0) return null;
    const taux = maitrisees / total;

    if (prochaine.diffJ <= 2) {
        return taux < 0.7
            ? { classe: 'urgent', texte: '⚠️ Ton contrôle est demain — reviens ce soir pour consolider les zones fragiles' }
            : { classe: 'bien-prepare', texte: '✅ Bien préparé — une dernière révision demain matin suffira' };
    }
    return taux < 0.5
        ? { classe: 'a-consolider', texte: "💪 Continue — reviens demain, tu as encore le temps de bien préparer ce contrôle" }
        : { classe: 'bonne-progression', texte: '🎯 Bonne progression — maintiens le rythme jusqu\'au contrôle' };
}

function afficherFinSessionFlash() {
    document.getElementById('barreProgressionFlash').style.width = '100%';
    document.getElementById('compteurFlash').textContent = flashSession.length + ' cartes révisées';
    document.getElementById('bandeauFeedback').style.display = 'none';
    document.getElementById('carteFlashcard').style.display = 'none';
    document.getElementById('controlesFlahs').style.display = 'none';
    const fin = document.getElementById('finSession');
    fin.style.display = '';

    const msgContexte = document.getElementById('finMessageContexte');
    const msg = calculerMessageFinSession();
    if (msg) {
        msgContexte.textContent = msg.texte;
        msgContexte.className = 'fin-message-contexte ' + msg.classe;
        msgContexte.style.display = '';
    } else {
        msgContexte.style.display = 'none';
    }

    document.getElementById('finStats').innerHTML =
        '<div class="fin-stat"><div class="fin-stat-n" style="color:#34C759;">' + flashResultats.maitrise + '</div><div class="fin-stat-l">Réponse immédiate</div></div>' +
        '<div class="fin-stat"><div class="fin-stat-n" style="color:#007AFF;">' + flashResultats.satisfaisant + '</div><div class="fin-stat-l">Après réflexion</div></div>' +
        '<div class="fin-stat"><div class="fin-stat-n" style="color:#FF9500;">' + flashResultats.fragile + '</div><div class="fin-stat-l">Fragile</div></div>' +
        '<div class="fin-stat"><div class="fin-stat-n" style="color:#FF3B30;">' + flashResultats.insuffisant + '</div><div class="fin-stat-l">À retravailler</div></div>';
    document.getElementById('finHint').textContent = (flashResultats.insuffisant + flashResultats.fragile) > 0
        ? 'Reviens demain pour consolider les cartes à retravailler.'
        : 'Excellent ! Continue comme ça.';
}

function recommencerSession() {
    document.getElementById('carteFlashcard').style.display = '';
    document.getElementById('controlesFlahs').style.display = '';
    construireVueRevisionCarte(flashSession);
}

function changerModeRevision(mode) {
    modeRevisionFlash = mode;
    afficherCarteFlash();
}

/* ── Aspect des cartes de révision ── */

// Pose la couleur de la matière sur la carte question et la carte réponse :
// bande du haut, pastille du badge, légère teinte de fond de la réponse.
function appliquerCouleurMatiere(hex) {
    const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',');
    ['carteFlashcard', 'zoneReponseFlash'].forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        el.style.setProperty('--matiere', hex);
        el.style.setProperty('--matiere-teinte', 'rgba(' + rgb + ',.16)');
        el.style.setProperty('--matiere-teinte-leger', 'rgba(' + rgb + ',.07)');
    });
}

// Un texte long garde une taille lisible sans déborder : la CSS réduit la
// police selon data-taille.
function ajusterTailleTexteCarte(el, texte) {
    const n = (texte || '').length;
    el.dataset.taille = n > 180 ? 'tres-long' : (n > 90 ? 'long' : '');
}

// "demain", "dans 3 jours", "dans 2 semaines"...
function libelleEcheance(jours) {
    if (jours <= 0) return "aujourd'hui";
    if (jours === 1) return 'demain';
    if (jours < 7) return 'dans ' + jours + ' jours';
    if (jours < 30) { const sem = Math.round(jours / 7); return 'dans ' + sem + (sem > 1 ? ' semaines' : ' semaine'); }
    const mois = Math.round(jours / 30);
    return 'dans ' + mois + ' mois';
}

// Sous chaque bouton d'évaluation, quand la carte reviendra si on le choisit.
// Calculé sur une COPIE de la progression avec le vrai algorithme (SM-2) :
// l'affichage est donc toujours identique à ce qui sera réellement appliqué.
function majEcheancesEvaluation(item) {
    const etat = item.support.etat[cleEtatItem(item)] || { box: 1 };
    [['insuffisant', 0], ['fragile', 2], ['satisfaisant', 4], ['maitrise', 5]].forEach(([cle, qualite]) => {
        const copie = JSON.parse(JSON.stringify(etat));
        appliquerSM2(copie, qualite);
        const el = document.querySelector('[data-echeance="' + cle + '"]');
        if (el) el.textContent = libelleEcheance(copie.intervalle);
    });
}

// Colore le bouton 💡 Indice dès qu'il y a quelque chose à voir dedans —
// l'indice du prof (texte ou audio) ou l'indice personnel de l'élève
// (texte ou audio) — même logique que les zones masquées.
function majBoutonIndiceFlash(carte, etat) {
    const aide = document.getElementById('zoneIndiceAide');
    if (!aide) return;
    const aUnIndice = !!(carte.indice || carte.indiceAudio || (etat && (etat.indicePerso || etat.indicePersoAudio)));
    aide.textContent = aUnIndice ? 'Touche pour le voir' : 'Pas encore d\'indice — touche pour ajouter le tien';
}

// Zone indice de la carte : un toucher l'ouvre, un autre la referme, à volonté.
// Une fois ouverte, seul l'en-tête la referme, pour pouvoir écrire son
// indice personnel ou écouter l'audio sans qu'elle se ferme.
function toggleIndiceFlash(ev) {
    const carte = document.getElementById('carteFlashcard');
    if (ev && carte.classList.contains('indice-ouvert') && !ev.target.closest('.zone-indice-entete')) return;
    carte.classList.toggle('indice-ouvert');
}

function afficherResumeBoitesFlash() { /* conservé pour compatibilité */ }

function lancerSessionAujourdhui() {
    const today = todayStr();
    const paires = [];
    supports.forEach(s => {
        if (s.type !== 'texte') return;
        const etat = s.etat || {};
        (s.cartes || []).forEach((c, i) => {
            if (!etat[i]) etat[i] = { box: 1, nextDue: today, indicePerso: '' };
            if (etat[i].nextDue <= today) paires.push({ support: s, idx: i });
        });
    });
    if (!paires.length) { alert("Aucune Flashcard à réviser aujourd'hui."); return; }
    supportActif = null;
    afficherVue('revisionCarte');
    construireVueRevisionCarte(paires);
}

// Fermer exercices
/* ================================================================
   SHEET AJOUTER UN SUPPORT
   ================================================================ */

let ficheContexte = null;

function ouvrirSheetActions(id, nom) {
    ficheContexte = id;
    const titre = document.getElementById('sheetActionsTitre');
    if (titre) titre.textContent = nom || 'Actions';
    const s = supports.find(x => x.id === id);
    // Toute fiche flashcards non vide peut être révisée dans les deux sens —
    // les deux tuiles sont proposées côte à côte au moment de choisir,
    // plutôt que de dépendre d'un réglage activé au préalable ailleurs.
    const estFlashcardsAvecCartes = !!(s && s.type === 'texte' && (s.cartes || []).length > 0);
    const btnInverse = document.getElementById('btnReviserInverseSheet');
    if (btnInverse) btnInverse.style.display = estFlashcardsAvecCartes ? '' : 'none';
    const titreNormal = document.getElementById('titreReviserNormalSheet');
    if (titreNormal) titreNormal.textContent = estFlashcardsAvecCartes ? 'Réviser — Question → Réponse' : 'Réviser';
    document.getElementById('sheetActionsFiche').style.display = '';
}

function fermerSheetActions(ev) {
    if (ev && ev.target !== document.getElementById('sheetActionsFiche')) return;
    document.getElementById('sheetActionsFiche').style.display = 'none';
    // NE PAS remettre ficheContexte à null ici — les actions l'utilisent après la fermeture
}

function actionFiche(action) {
    // Capture l'ID avant fermeture
    const id = ficheContexte;
    ficheContexte = null;
    document.getElementById('sheetActionsFiche').style.display = 'none';
    if (!id) return;
    if (action === 'reviser') ouvrirRevision(id);
    else if (action === 'reviser-inverse') demarrerRevisionInverse(id);
    else if (action === 'modifier') ouvrirEdition(id);
    else if (action === 'renommer') ouvrirModifierSupport(id);
    else if (action === 'exporter') ouvrirSheetPartage(id);
    else if (action === 'supprimer') supprimerFiche(id);
}

/* ---------------- Partager / Exporter une fiche (QR code ou fichier) ---------------- */
let partageContexteId = null;

function ouvrirSheetPartage(id) {
    const s = supports.find(x => x.id === id);
    if (!s) return;
    partageContexteId = id;
    document.getElementById('sheetPartageTitre').textContent = s.nom;
    const tuiles = document.getElementById('sheetPartageTuiles');
    if (s.type === 'texte') {
        // Flashcards : QR code (instantané) ou fichier (mail/AirDrop/EcoleDirecte).
        tuiles.innerHTML = `
            <button type="button" class="sheet-tuile" onclick="lancerPartageQR()">
                <div class="sheet-tuile-ic">🔗</div>
                <div class="sheet-tuile-texte">
                    <div class="sheet-tuile-titre">QR Code</div>
                    <div class="sheet-tuile-sous">Partage instantané avec un camarade</div>
                </div>
            </button>
            <button type="button" class="sheet-tuile" onclick="lancerPartageFichier()">
                <div class="sheet-tuile-ic">📨</div>
                <div class="sheet-tuile-texte">
                    <div class="sheet-tuile-titre">Fichier</div>
                    <div class="sheet-tuile-sous">Par mail, AirDrop ou EcoleDirecte</div>
                </div>
            </button>`;
    } else {
        // Cours masqué (image) : trop volumineux pour un QR code, fichier uniquement
        // (AirDrop apparaît automatiquement dans la feuille de partage native iOS).
        tuiles.innerHTML = `
            <button type="button" class="sheet-tuile" onclick="lancerPartageFichier()">
                <div class="sheet-tuile-ic">📨</div>
                <div class="sheet-tuile-texte">
                    <div class="sheet-tuile-titre">Fichier</div>
                    <div class="sheet-tuile-sous">Par AirDrop, mail ou EcoleDirecte</div>
                </div>
            </button>`;
    }
    document.getElementById('sheetPartage').style.display = '';
}

function fermerSheetPartage(ev) {
    if (ev && ev.target !== document.getElementById('sheetPartage')) return;
    document.getElementById('sheetPartage').style.display = 'none';
}

function lancerPartageFichier() {
    const id = partageContexteId;
    fermerSheetPartage();
    if (id) exporterSupportId(id);
}

let qrJsCharge = false;
function chargerQrJs() {
    return new Promise((resolve, reject) => {
        if (window.QRCode) { qrJsCharge = true; resolve(); return; }
        const script = document.createElement('script');
        script.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
        script.onload = () => { qrJsCharge = true; resolve(); };
        script.onerror = () => reject(new Error('chargement impossible'));
        document.head.appendChild(script);
    });
}

async function lancerPartageQR() {
    const id = partageContexteId;
    fermerSheetPartage();
    const s = supports.find(x => x.id === id);
    if (!s) return;

    const paquet = { type: 'sauvegarde-memo-revisions', version: 1, exporteLe: new Date().toISOString(), supports: [s] };
    const json = JSON.stringify(paquet);

    // Une fiche trop volumineuse produirait un QR code trop dense pour être scanné.
    if (json.length > 2000) {
        alert("Cette fiche est trop volumineuse pour un QR code.\n\nExporte-la plutôt en fichier (mail, AirDrop...).");
        exporterSupportId(id);
        return;
    }

    try {
        await chargerQrJs();
    } catch (e) {
        alert("Impossible de charger le générateur de QR code (connexion internet nécessaire).");
        return;
    }

    const base64 = btoa(unescape(encodeURIComponent(json)));
    const urlQR = window.location.origin + window.location.pathname + '?import=' + base64;

    const conteneur = document.getElementById('qrCodeConteneur');
    conteneur.innerHTML = '';
    new window.QRCode(conteneur, { text: urlQR, width: 256, height: 256 });
    document.getElementById('modalQRTitre').textContent = s.nom;
    document.getElementById('modalQR').style.display = 'flex';
}

function fermerModalQR() {
    document.getElementById('modalQR').style.display = 'none';
}

/* ---------------- Sheet actions matière (grille de tuiles) ---------------- */
let matiereContexte = null;

function ouvrirSheetActionsMatiere(matiere) {
    matiereContexte = matiere;
    const titre = document.getElementById('sheetActionsMatiereTitre');
    if (titre) titre.textContent = matiere;
    const sousReviser = document.getElementById('sheetActionsMatiereSousReviser');
    if (sousReviser) sousReviser.textContent = 'de ' + matiere;
    const sousExporter = document.getElementById('sheetActionsMatiereSousExporter');
    if (sousExporter) sousExporter.textContent = 'de ' + matiere;
    document.getElementById('sheetActionsMatiere').style.display = '';
}

function fermerSheetActionsMatiere(ev) {
    if (ev && ev.target !== document.getElementById('sheetActionsMatiere')) return;
    document.getElementById('sheetActionsMatiere').style.display = 'none';
}

function actionMatiere(action) {
    const matiere = matiereContexte;
    matiereContexte = null;
    document.getElementById('sheetActionsMatiere').style.display = 'none';
    if (!matiere) return;
    if (action === 'exporter') exporterMatiere(matiere);
    else if (action === 'reviser') ouvrirSessionMelangee(matiere);
}

function exporterMatiere(matiere) {
    const supportsMatiere = supports.filter(s => (s.matiere || 'Autre') === matiere);
    if (supportsMatiere.length === 0) { alert("Aucune fiche dans « " + matiere + " » à exporter."); return; }
    const paquet = { type: 'sauvegarde-memo-revisions', version: 1, exporteLe: new Date().toISOString(), supports: supportsMatiere };
    const blob = new Blob([JSON.stringify(paquet, null, 2)], { type: 'application/octet-stream' });
    const nomMatiereFichier = matiere.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40);
    const dateStr = new Date().toISOString().slice(0, 10);
    exporterFichierApp(blob, 'export-' + nomMatiereFichier + '-' + dateStr + '.json');
}

function fermerSheetExportImport(ev) {
    if (ev && ev.target !== document.getElementById('sheetExportImport')) return;
    document.getElementById('sheetExportImport').style.display = 'none';
}

function supprimerFiche(id) {
    const s = supports.find(x => x.id === id);
    if (!s) return;
    if (!confirm('Supprimer définitivement « ' + s.nom + ' » ?')) return;
    supports = supports.filter(x => x.id !== id);
    sauvegarderSupports();
    afficherBibliotheque();
}

function ouvrirSheetAjouter() {
    const sheet = document.getElementById('sheetAjouter');
    if (sheet) sheet.style.display = '';
}

function fermerSheetAjouter(ev) {
    if (ev && ev.target !== document.getElementById('sheetAjouter')) return;
    const sheet = document.getElementById('sheetAjouter');
    if (sheet) sheet.style.display = 'none';
}

// Connecter l'import flash à la feuille
document.addEventListener('DOMContentLoaded', () => {
    // inputImportFlash et inputImportTotal partagent le même handler que inputImport
    ['inputImportFlash', 'inputImportTotal'].forEach(id => {
        const inp = document.getElementById(id);
        if (inp) inp.onchange = (e) => {
            const main = document.getElementById('inputImport');
            if (main && main.onchange) main.onchange(e);
        };
    });
});

/* ================================================================
   ONBOARDING
   ================================================================ */

let obSlideActuel = 1;
let obTypeChoisi = 'texte';

function cacherBannieresSauvegarde() {
    const el = document.getElementById('banniereSauvegarde');
    if (el) el.style.display = 'none';
    // Ne pas re-montrer avant 3 jours même sans sauvegarder
    localStorage.setItem('memo_banniere_ignoree', Date.now().toString());
}

function verifierRappelSauvegarde() {
    if (supports.length === 0) return; // Rien à sauvegarder
    const banniere = document.getElementById('banniereSauvegarde');
    if (!banniere) return;

    const DELAI_SAUVEGARDE = 7 * 24 * 60 * 60 * 1000; // 7 jours
    const DELAI_IGNORE = 3 * 24 * 60 * 60 * 1000;      // 3 jours si ignorée

    const derniereSauvegarde = parseInt(localStorage.getItem('memo_derniere_sauvegarde') || '0');
    const derniereIgnoree = parseInt(localStorage.getItem('memo_banniere_ignoree') || '0');
    const maintenant = Date.now();

    // Ne pas afficher si ignorée il y a moins de 7 jours
    if (derniereIgnoree && maintenant - derniereIgnoree < DELAI_IGNORE) return;

    // Afficher si jamais sauvegardé ou si ça fait plus de 7 jours
    if (!derniereSauvegarde || maintenant - derniereSauvegarde > DELAI_SAUVEGARDE) {
        const texteEl = document.getElementById('texteBanniereSauvegarde');
        if (texteEl) {
            if (!derniereSauvegarde) {
                texteEl.textContent = 'Tu n\'as jamais sauvegardé tes fiches. Mets-les à l\'abri dans ton cloud : en cas de problème, tu pourrais tout perdre.';
            } else {
                const joursDepuis = Math.round((maintenant - derniereSauvegarde) / (24 * 60 * 60 * 1000));
                texteEl.textContent = 'Dernière sauvegarde il y a ' + joursDepuis + ' jours — pense à mettre tes fiches à jour dans ton cloud.';
            }
        }
        banniere.style.display = 'flex';
    }
}

function verifierOnboarding() {
    const deja = localStorage.getItem('memo_onboarding_v1');
    if (!deja && supports.length === 0) {
        document.getElementById('overlayOnboarding').style.display = 'flex';
    }
}

function avancerOnboarding() {
    if (obSlideActuel < 3) {
        document.getElementById('slide' + obSlideActuel).style.display = 'none';
        obSlideActuel++;
        document.getElementById('slide' + obSlideActuel).style.display = '';
        document.querySelectorAll('.ob-dot').forEach((d, i) => d.classList.toggle('on', i === obSlideActuel - 1));
        const btn = document.getElementById('obBtnSuite');
        const textes = { 1: 'Découvrir →', 2: 'Choisir ma première fiche →', 3: "C'est parti 🚀" };
        btn.textContent = textes[obSlideActuel] || "C'est parti 🚀";
    } else {
        terminerOnboarding(obTypeChoisi);
    }
}

function selectTypeOb(type, el) {
    obTypeChoisi = type;
    document.querySelectorAll('.ob-choix-carte').forEach(c => c.classList.remove('selectionne'));
    el.classList.add('selectionne');
}

function terminerOnboarding(type) {
    localStorage.setItem('memo_onboarding_v1', '1');
    document.getElementById('overlayOnboarding').style.display = 'none';
    if (type === 'import') {
        document.getElementById('inputImport').click();
    } else if (type === 'texte' || type === 'image') {
        creerNouveauSupport(type);
    }
}

/* ================================================================
   FIN DE SESSION ENRICHIE
   ================================================================ */

/* ── Indice vocal élève (indice perso enregistré à la voix) ── */

let indiceMediaRecorder = null;
let indiceAudioChunks = [];
let indiceEnregistrement = false;

function toggleEnrIndicePerso() {
    if (indiceEnregistrement) {
        arreterEnrIndicePerso();
    } else {
        demarrerEnrIndicePerso();
    }
}

function demarrerEnrIndicePerso() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        alert("L'enregistrement audio n'est pas disponible sur cet appareil.");
        return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
        indiceAudioChunks = [];
        const options = MediaRecorder.isTypeSupported('audio/mp4') ? { mimeType: 'audio/mp4' } :
                        MediaRecorder.isTypeSupported('audio/webm') ? { mimeType: 'audio/webm' } : {};
        indiceMediaRecorder = new MediaRecorder(stream, options);
        indiceMediaRecorder.ondataavailable = e => { if (e.data.size > 0) indiceAudioChunks.push(e.data); };
        indiceMediaRecorder.onstop = () => {
            stream.getTracks().forEach(t => t.stop());
            const blob = new Blob(indiceAudioChunks, { type: indiceMediaRecorder.mimeType });
            const reader = new FileReader();
            reader.onload = ev => {
                const item = flashSession[flashIndex % flashSession.length];
                if (!item) return;
                // cleEtatItem (pas item.idx) : en sens inversé, l'indice audio
                // doit se ranger sous la clé '_inv', sinon il était perdu en
                // silence (etat[item.idx] n'existe pas dans ce sens).
                const cle = cleEtatItem(item);
                if (!item.support.etat[cle]) return;
                item.support.etat[cle].indicePersoAudio = ev.target.result;
                sauvegarderSupports();
                majUIIndiceAudio(ev.target.result);
                majBoutonIndiceFlash(item.support.cartes[item.idx], item.support.etat[cle]);
            };
            reader.readAsDataURL(blob);
            indiceEnregistrement = false;
            const btn = document.getElementById('btnEnrIndicePerso');
            if (btn) { btn.textContent = ''; btn.innerHTML = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 1a4 4 0 0 1 4 4v7a4 4 0 0 1-8 0V5a4 4 0 0 1 4-4z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="12" y1="19" x2="12" y2="23" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="8" y1="23" x2="16" y2="23" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg> Enregistrer ma voix'; btn.classList.remove('enregistrement'); }
        };
        indiceMediaRecorder.start();
        indiceEnregistrement = true;
        const btn = document.getElementById('btnEnrIndicePerso');
        if (btn) { btn.textContent = '⏹ Arrêter'; btn.classList.add('enregistrement'); }
    }).catch(() => alert("Impossible d'accéder au microphone."));
}

function arreterEnrIndicePerso() {
    if (indiceMediaRecorder && indiceMediaRecorder.state === 'recording') {
        indiceMediaRecorder.stop();
    }
}

function majUIIndiceAudio(src) {
    const lecteur = document.getElementById('lecteurIndicePerso');
    const btnSuppr = document.getElementById('btnSuppIndiceAudio');
    if (src) {
        lecteur.src = src;
        lecteur.style.display = '';
        if (btnSuppr) btnSuppr.style.display = '';
    } else {
        lecteur.src = '';
        lecteur.style.display = 'none';
        if (btnSuppr) btnSuppr.style.display = 'none';
    }
}

function supprimerIndiceAudio() {
    const item = flashSession[flashIndex % flashSession.length];
    if (!item) return;
    const cle = cleEtatItem(item);
    if (!item.support.etat[cle]) return;
    delete item.support.etat[cle].indicePersoAudio;
    sauvegarderSupports();
    majUIIndiceAudio(null);
    majBoutonIndiceFlash(item.support.cartes[item.idx], item.support.etat[cle]);
}

/* ── Haptic feedback ── */
function haptic(type) {
    if (!navigator.vibrate) return;
    if (type === 'select') navigator.vibrate(6);
    else if (type === 'success') navigator.vibrate(10);
    else if (type === 'error') navigator.vibrate([20, 40, 20]);
    else if (type === 'light') navigator.vibrate(4);
}

/* ── Animation entrée carte ── */
function animerEntree(el, cls) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth; // force reflow
    el.classList.add(cls);
    el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
}

/* ── Bibliothèque : grille de matières + détail par matière (chapitres en accordéon) ── */
let bibliothequeMatiereActive = null; // null = grille des matières ; sinon nom de la matière en cours de détail
let bibliothequeChapitresOuverts = new Set(); // clés "matiere::chapitre" actuellement dépliées

function duesSupport(s) {
    return s.type === 'texte'
        ? (s.cartes || []).filter((c, i) => { const e = s.etat[i]; return !e || estDueDate(e.nextDue); }).length
        : (s.pages || []).reduce((a, p, pi) => a + (p.zones || []).filter((z, zi) => { const e = s.etat[pi + '_' + zi]; return !e || estDueDate(e.nextDue); }).length, 0);
}

function htmlLigneFicheBib(s) {
    const { maitrisees, total } = calculerProgression(s);
    const pct = total > 0 ? Math.round(maitrisees / total * 100) : 0;
    const archive = pct === 100 && total > 0;
    const couleur = pct >= 80 ? '#34C759' : pct >= 40 ? '#FF9500' : '#007AFF';
    return `<div class="bib-support-row" data-id="${s.id}" style="cursor:pointer;">
        ${vignetteSupport(s)
            ? `<img src="${vignetteSupport(s)}" alt="" style="width:40px;height:40px;object-fit:cover;border-radius:8px;flex-shrink:0;">`
            : `<div class="bib-support-ic">${s.type === 'texte' ? '🗒️' : '🖼️'}</div>`
        }
        <div class="bib-support-nom">${echapperHtml(s.nom)}${archive ? '<span class="tag-archive">Archivé ✓</span>' : ''}</div>
        <span class="bib-support-pct" style="color:${couleur};">${pct}%</span>
        <button class="btn-actions-fiche" data-fiche-id="${s.id}" data-fiche-nom="${echapperHtml(s.nom).replace(/"/g,'&quot;')}" style="background:none;border:none;font-size:20px;cursor:pointer;padding:4px 10px;color:var(--gris-texte);" type="button">⋯</button>
    </div>`;
}

function afficherBibliotheque(filtre) {
    majDerniereSauvegardeUI();
    const liste = document.getElementById('listeBibliotheque');
    if (!liste) return;
    const recherche = (filtre || '').toLowerCase().trim();

    // Trier les supports par matière puis chapitre
    const parMatiere = {};
    supports.forEach(s => {
        const m = s.matiere || 'Autre';
        if (!parMatiere[m]) parMatiere[m] = {};
        const ch = s.chapitre || '—';
        if (!parMatiere[m][ch]) parMatiere[m][ch] = [];
        parMatiere[m][ch].push(s);
    });

    let html;

    if (recherche) {
        // Recherche active : liste plate groupée matière → chapitre, tout déplié,
        // pour retrouver une fiche sans avoir à naviguer dans les tuiles.
        html = Object.keys(parMatiere).sort().map(matiere => {
            const chapitres = parMatiere[matiere];
            const chapHtml = Object.keys(chapitres).sort().map(chap => {
                const supChap = chapitres[chap].filter(s =>
                    (s.nom || '').toLowerCase().includes(recherche) ||
                    (s.chapitre || '').toLowerCase().includes(recherche) ||
                    (s.matiere || '').toLowerCase().includes(recherche)
                );
                if (supChap.length === 0) return '';
                const duesChap = supChap.reduce((n, s) => n + duesSupport(s), 0);
                const badgeHtml = duesChap > 0 ? `<span class="bib-chap-badge due">${duesChap}</span>` : `<span class="bib-chap-badge ok">✓</span>`;
                const chapLabel = chap === '—' ? 'Sans chapitre' : echapperHtml(chap);
                return `<div class="bib-chap-bloc">
                    <div class="bib-chap-header">
                        <div><div class="bib-chap-nom">${chapLabel}</div><div class="bib-chap-meta">${supChap.length} fiche${supChap.length > 1 ? 's' : ''}</div></div>
                        ${badgeHtml}
                    </div>
                    ${supChap.map(htmlLigneFicheBib).join('')}
                </div>`;
            }).join('');
            if (!chapHtml.trim()) return '';
            return `<div class="bib-mat-section">
                <div class="bib-mat-titre">${ICONES_MATIERES[matiere] || '📦'} ${matiere}</div>
                ${chapHtml}
            </div>`;
        }).join('');
        html = html || '<div class="vide">Aucune fiche trouvée.</div>';

    } else if (bibliothequeMatiereActive && parMatiere[bibliothequeMatiereActive]) {
        // Vue détail d'une matière : en-tête coloré + chapitres en accordéon
        const matiere = bibliothequeMatiereActive;
        const chapitres = parMatiere[matiere];
        const supportsMatiere = Object.values(chapitres).flat();
        const duesMatiere = supportsMatiere.reduce((n, s) => n + duesSupport(s), 0);
        const progMatiere = supportsMatiere.reduce((acc, s) => {
            const { maitrisees, total } = calculerProgression(s);
            acc.mait += maitrisees; acc.total += total; return acc;
        }, { mait: 0, total: 0 });
        const pctMatiere = progMatiere.total > 0 ? Math.round(progMatiere.mait / progMatiere.total * 100) : 0;
        const nomsChap = Object.keys(chapitres).sort();

        const chapHtml = nomsChap.map(chap => {
            const supChap = chapitres[chap];
            const duesChap = supChap.reduce((n, s) => n + duesSupport(s), 0);
            const badgeHtml = duesChap > 0 ? `<span class="bib-chap-badge due">${duesChap}</span>` : `<span class="bib-chap-badge ok">✓</span>`;
            const chapLabel = chap === '—' ? 'Sans chapitre' : echapperHtml(chap);
            const cle = matiere + '::' + chap;
            // Un seul chapitre : pas d'intérêt à le replier.
            const ouvert = nomsChap.length === 1 || bibliothequeChapitresOuverts.has(cle);
            return `<div class="bib-chap-bloc">
                <div class="bib-chap-header" data-chap-key="${echapperHtml(cle)}">
                    <div><div class="bib-chap-nom">${chapLabel}</div><div class="bib-chap-meta">${supChap.length} fiche${supChap.length > 1 ? 's' : ''}</div></div>
                    <div style="display:flex;align-items:center;">
                        ${badgeHtml}
                        <span class="bib-chap-chevron${ouvert ? ' ouvert' : ''}">›</span>
                    </div>
                </div>
                ${ouvert ? supChap.map(htmlLigneFicheBib).join('') : ''}
            </div>`;
        }).join('');

        html = `<div class="bib-back" data-bib-retour="1">‹ Toutes les matières</div>
            <div class="bib-mat-header" style="background:${gradientMatiere(matiere)};">
                <div class="h-ic">${ICONES_MATIERES[matiere] || '📦'}</div>
                <div>
                    <div class="h-nom">${echapperHtml(matiere)}</div>
                    <div class="h-meta">${supportsMatiere.length} fiche${supportsMatiere.length > 1 ? 's' : ''} · ${duesMatiere} due${duesMatiere > 1 ? 's' : ''} · ${pctMatiere}% maîtrisé</div>
                </div>
            </div>
            ${chapHtml}`;

    } else {
        // Grille des matières (vue par défaut)
        bibliothequeMatiereActive = null;
        const matieresTriees = Object.keys(parMatiere).sort((a, b) => {
            const ia = ORDRE_MATIERES.indexOf(a), ib = ORDRE_MATIERES.indexOf(b);
            return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
        });
        const tuiles = matieresTriees.map(matiere => {
            const supportsMatiere = Object.values(parMatiere[matiere]).flat();
            const duesMatiere = supportsMatiere.reduce((n, s) => n + duesSupport(s), 0);
            const prog = supportsMatiere.reduce((acc, s) => {
                const { maitrisees, total } = calculerProgression(s);
                acc.mait += maitrisees; acc.total += total; return acc;
            }, { mait: 0, total: 0 });
            const pct = prog.total > 0 ? Math.round(prog.mait / prog.total * 100) : 0;
            const badge = duesMatiere > 0
                ? `<div class="bib-tuile-badge">${duesMatiere} due${duesMatiere > 1 ? 's' : ''}</div>`
                : `<div class="bib-tuile-badge" style="background:rgba(255,255,255,0.3);">✓ À jour</div>`;
            return `<div class="bib-tuile" data-matiere="${echapperHtml(matiere)}" style="background:${gradientMatiere(matiere)};">
                <button type="button" class="bib-tuile-menu" data-menu-matiere="${echapperHtml(matiere)}">⋯</button>
                ${badge}
                <div class="bib-tuile-ic">${ICONES_MATIERES[matiere] || '📦'}</div>
                <div class="bib-tuile-nom">${echapperHtml(matiere)}</div>
                <div class="bib-tuile-meta">${supportsMatiere.length} fiche${supportsMatiere.length > 1 ? 's' : ''}</div>
                <div class="bib-tuile-barre"><div class="bib-tuile-fill" style="width:${pct}%"></div></div>
            </div>`;
        }).join('');
        html = tuiles ? `<div class="bib-tuiles-grid">${tuiles}</div>` : '<div class="vide">Tu n\'as pas encore de fiche. Tape le + pour commencer !</div>';
    }

    liste.innerHTML = html;

    // Délégation événements — écouteur unique — ne pas en ajouter un nouveau à chaque appel
    if (!liste.dataset.listenerInit) {
        liste.dataset.listenerInit = '1';
        liste.addEventListener('click', function(ev) {
            const btnActions = ev.target.closest('.btn-actions-fiche');
            if (btnActions) {
                ev.stopPropagation();
                ouvrirSheetActions(btnActions.dataset.ficheId, btnActions.dataset.ficheNom);
                return;
            }
            const row = ev.target.closest('.bib-support-row[data-id]');
            if (row) {
                ouvrirRevision(row.dataset.id);
                return;
            }
            const menuMatiere = ev.target.closest('.bib-tuile-menu[data-menu-matiere]');
            if (menuMatiere) {
                ev.stopPropagation();
                ouvrirSheetActionsMatiere(menuMatiere.dataset.menuMatiere);
                return;
            }
            const tuile = ev.target.closest('.bib-tuile[data-matiere]');
            if (tuile) {
                bibliothequeMatiereActive = tuile.dataset.matiere;
                bibliothequeChapitresOuverts.clear();
                afficherBibliotheque(document.getElementById('bibSearchInput') ? document.getElementById('bibSearchInput').value : '');
                return;
            }
            const retour = ev.target.closest('[data-bib-retour]');
            if (retour) {
                bibliothequeMatiereActive = null;
                afficherBibliotheque('');
                const champ = document.getElementById('bibSearchInput');
                if (champ) champ.value = '';
                return;
            }
            const chapHdr = ev.target.closest('.bib-chap-header[data-chap-key]');
            if (chapHdr) {
                const cle = chapHdr.dataset.chapKey;
                if (bibliothequeChapitresOuverts.has(cle)) bibliothequeChapitresOuverts.delete(cle);
                else bibliothequeChapitresOuverts.add(cle);
                afficherBibliotheque(document.getElementById('bibSearchInput') ? document.getElementById('bibSearchInput').value : '');
            }
        });
    }
}

function filtrerBibliotheque(val) { afficherBibliotheque(val); }

function estDueDate(dateStr) {
    if (!dateStr) return true;
    return dateStr <= todayStr();
}

function migrerVersPagesEtType(liste) {
    let modifie = false;
    liste.forEach(s => {
        if (!s.type) { s.type = 'image'; modifie = true; }
        if (s.type === 'image' && !s.pages) {
            s.pages = [{ image: s.image || '', zones: s.zones || [] }];
            delete s.image;
            delete s.zones;
            // Les anciennes clés d'état (juste l'index de zone) deviennent "0_index" (page 0)
            const nouvelEtat = {};
            Object.keys(s.etat || {}).forEach(k => { nouvelEtat['0_' + k] = s.etat[k]; });
            s.etat = nouvelEtat;
            modifie = true;
        }
        if (s.type === 'texte' && !s.cartes) { s.cartes = []; modifie = true; }
    });
    return modifie;
}

/* ---------------- Démarrage ---------------- */

/* ---------------- Import direct via lien (?import=fichier.json) ---------------- */

async function traiterImportDepuisLien() {
    const params = new URLSearchParams(window.location.search);
    const valeur = params.get('import');
    if (!valeur) return;

    // On retire le paramètre de l'URL tout de suite, pour ne pas reproposer l'import à chaque rechargement.
    const urlSansParam = window.location.pathname;
    window.history.replaceState({}, '', urlSansParam);

    let paquet = null;
    let viaCamarade = false;

    // Cas 1 — QR code : le paramètre contient directement le JSON encodé en base64.
    try {
        const json = decodeURIComponent(escape(atob(valeur)));
        paquet = JSON.parse(json);
        viaCamarade = true;
    } catch (e) { paquet = null; }

    // Cas 2 — lien classique : le paramètre est le nom d'un fichier JSON à récupérer.
    if (!paquet) {
        let urlFichier;
        try { urlFichier = new URL(valeur, window.location.href).href; }
        catch (e) { return; }
        try {
            const reponse = await fetch(urlFichier);
            if (!reponse.ok) throw new Error('introuvable');
            paquet = await reponse.json();
        } catch (e) {
            alert("Impossible de récupérer le paquet à importer (" + valeur + "). Vérifie ta connexion ou demande à ton professeur de revérifier le lien.");
            return;
        }
    }

    const liste = Array.isArray(paquet) ? paquet : paquet.supports;
    if (!Array.isArray(liste) || liste.length === 0) {
        alert("Ce lien ne contient pas de paquet valide.");
        return;
    }
    const nomsAffiches = liste.map(s => s.nom || 'Sans titre').join(', ');
    const question = viaCamarade
        ? 'Tu vas importer la fiche de ton camarade : « ' + nomsAffiches + ' ». OK ?'
        : 'Importer ce paquet proposé par ton professeur : « ' + nomsAffiches + ' » ?';
    if (!confirm(question)) return;

    liste.forEach((s) => { supports.push(Object.assign({}, s, { id: genererId() })); });
    migrerVersPagesEtType(supports);
    await sauvegarderSupports();
    afficherAccueil();
    alert('Fiche importée : ' + nomsAffiches);
}

(async function demarrer() {
    supports = await chargerSupports();
    if (migrerVersPagesEtType(supports)) await sauvegarderSupports();
    await mettreAJourStreak();
    preferencesDys = await chargerPreferencesDys();
    appliquerPreferencesDys();
    modulesActifs = await chargerModules();
    appliquerModules();
    objectifs = await chargerObjectifs();
    etiquettesAgenda = await chargerEtiquettesAgenda();
    afficherAccueil();
    afficherBanniereEcranAccueilSiBesoin();
    verifierOnboarding();
    await traiterImportDepuisLien();
    if (window.compte) window.compte.demarrer(); // après le chargement des fiches

    if ('serviceWorker' in navigator) {
        // BUG CRITIQUE corrigé ici (v127) : ce bloc attendait l'événement
        // 'load' de la fenêtre avant d'enregistrer le service worker. Or le
        // code au-dessus (chargerSupports, mettreAJourStreak, etc.) contient
        // une longue chaîne d'attentes IndexedDB qui prend largement plus de
        // temps que le chargement de la page elle-même — 'load' se déclenche
        // presque instantanément (souvent <50ms), bien avant qu'on atteigne
        // cette ligne. Le listener était donc posé APRÈS que l'événement ait
        // déjà eu lieu, et ne se déclenchait alors plus jamais : sur un
        // appareil neuf, le service worker ne s'installait tout simplement
        // jamais, et sur un appareil ayant déjà un ancien service worker
        // installé, aucune vérification de mise à jour n'était plus jamais
        // relancée — l'app restait bloquée indéfiniment sur son ancienne
        // version, quel que soit le nombre de mises à jour publiées depuis.
        // On enregistre donc directement, sans attendre 'load'.
        (() => {
            // updateViaCache: 'none' empêche le navigateur de servir une copie
            // périmée de service-worker.js lui-même depuis le cache HTTP —
            // sans ça, une mise à jour peut ne jamais être détectée.
            // Après une mise à jour automatique, un petit message le confirme.
            try {
                if (sessionStorage.getItem('maj_appliquee')) {
                    sessionStorage.removeItem('maj_appliquee');
                    setTimeout(() => afficherToastMsg('✅ L\'application a été mise à jour', 2500), 800);
                }
            } catch (e) { /* tant pis */ }
            navigator.serviceWorker.register('service-worker.js', { updateViaCache: 'none' }).then((registration) => {
                // Force une vérification immédiate d'une nouvelle version,
                // puis à chaque retour dans l'app (iPad : l'app reste souvent
                // ouverte en arrière-plan pendant des jours).
                registration.update();
                document.addEventListener('visibilitychange', () => {
                    if (document.visibilityState === 'visible') registration.update().catch(() => {});
                });

                // Une mise à jour déjà téléchargée attend d'être activée (l'app a
                // été rouverte après coup) : on prévient l'élève tout de suite.
                if (registration.waiting) {
                    afficherBanniereMiseAJour(registration.waiting);
                }

                // Dès qu'une mise à jour est détectée et prête, on affiche la
                // bannière — c'est l'élève qui choisit quand recharger, pour ne
                // pas l'interrompre en pleine révision.
                registration.addEventListener('updatefound', () => {
                    const nouveauSW = registration.installing;
                    if (!nouveauSW) return;
                    nouveauSW.addEventListener('statechange', () => {
                        if (nouveauSW.state === 'installed' && navigator.serviceWorker.controller) {
                            afficherBanniereMiseAJour(nouveauSW);
                        }
                    });
                });
            }).catch(() => { /* mode hors-ligne indisponible, l'app reste utilisable en ligne */ });

            // Une fois que le nouveau SW a pris le contrôle (après le clic sur
            // "Mettre à jour"), on recharge la page une seule fois pour que
            // l'élève obtienne bien le code à jour.
            let dejaRecharge = false;
            navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (dejaRecharge) return;
                dejaRecharge = true;
                window.location.reload();
            });
        })();
    }
})();
