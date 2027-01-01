/* ============================================================
   Mon compte : synchronisation facultative des fiches et des progrès
   entre plusieurs appareils (Supabase). Sans connexion à un compte,
   rien de ce fichier n'envoie quoi que ce soit.
   La clé ci-dessous est la clé publique du projet : la protection des
   données est assurée côté serveur (voir supabase/schema.sql).
   ============================================================ */
(function () {
    const URL_BASE = 'https://ptsbztkpbvczmmxpbkbb.supabase.co';
    const CLE_PUBLIQUE = 'sb_publishable_x0VQzy2_xKh8ISkfkRlgjg_yYoMucQR';

    const CLE_SESSION = 'memo_compte_session';
    const CLE_PROPRIETAIRE = 'memo_compte_proprietaire'; // compte auquel les fiches de cet appareil sont liées
    const CLE_VISIBLE = 'memo_compte_visible'; // cadre « Mon compte » affiché sur cet appareil
    const cleRepere = (uid) => 'memo_compte_repere_' + uid; // état de chaque fiche à la dernière synchro

    let enCours = false;
    let aEnvoyer = false;
    let ecritureInterne = false;
    let derniereSynchro = 0;
    let minuteur = null;
    let message = '';

    /* ---------- Petits outils ---------- */
    function lire(cle) {
        try { return JSON.parse(localStorage.getItem(cle)); } catch (e) { return null; }
    }
    function ecrire(cle, valeur) {
        try {
            if (valeur === null) localStorage.removeItem(cle);
            else localStorage.setItem(cle, JSON.stringify(valeur));
        } catch (e) { /* tant pis */ }
    }
    const session = () => lire(CLE_SESSION);

    // Écriture "canonique" (clés triées) : le serveur ne conserve pas l'ordre
    // des clés, il ne doit pas compter comme une modification.
    function canonique(v) {
        if (Array.isArray(v)) return '[' + v.map(x => canonique(x === undefined ? null : x)).join(',') + ']';
        if (v && typeof v === 'object') {
            return '{' + Object.keys(v).filter(k => v[k] !== undefined).sort()
                .map(k => JSON.stringify(k) + ':' + canonique(v[k])).join(',') + '}';
        }
        return JSON.stringify(v === undefined ? null : v);
    }
    function empreinte(v) {
        const s = canonique(v);
        let a = 0xdeadbeef, b = 0x41c6ce57;
        for (let i = 0; i < s.length; i++) {
            const c = s.charCodeAt(i);
            a = Math.imul(a ^ c, 2654435761);
            b = Math.imul(b ^ c, 1597334677);
        }
        return (a >>> 0).toString(36) + (b >>> 0).toString(36) + s.length.toString(36);
    }
    function sansEtat(fiche) {
        const copie = Object.assign({}, fiche);
        delete copie.etat;
        return copie;
    }
    function repereDe(fiche, dateServeur) {
        const etat = {};
        Object.keys(fiche.etat || {}).forEach(k => { etat[k] = empreinte(fiche.etat[k]); });
        return { h: empreinte(fiche), c: empreinte(sansEtat(fiche)), e: etat, d: dateServeur };
    }

    /* ---------- Fusion quand les deux appareils ont changé la même fiche ---------- */
    function fusionner(locale, distante, repere) {
        const etatL = locale.etat || {}, etatD = distante.etat || {};
        const etat = {};
        new Set([...Object.keys(etatL), ...Object.keys(etatD)]).forEach(k => {
            const l = etatL[k], d = etatD[k];
            if (l === undefined) { etat[k] = d; return; }
            if (d === undefined) { etat[k] = l; return; }
            const base = repere && repere.e[k];
            if (base && empreinte(l) === base) etat[k] = d;
            else if (base && empreinte(d) === base) etat[k] = l;
            // Révisée des deux côtés : on garde celle qui revient le plus tôt.
            else etat[k] = String(d.nextDue || '') < String(l.nextDue || '') ? d : l;
        });

        const contenuL = empreinte(sansEtat(locale)), contenuD = empreinte(sansEtat(distante));
        let contenu = locale, copie = null;
        if (contenuL !== contenuD) {
            if (repere && contenuL === repere.c) contenu = distante;
            else if (!(repere && contenuD === repere.c)) {
                // Texte modifié des deux côtés : on ne choisit pas, on garde les deux.
                copie = Object.assign({}, distante, { id: genererId(), nom: (distante.nom || 'Fiche') + ' (autre appareil)' });
            }
        }
        return { fiche: Object.assign({}, contenu, { etat: etat }), copie: copie };
    }

    /* ---------- Échanges avec le serveur ---------- */
    async function appel(chemin, options, jeton) {
        const entetes = Object.assign({ apikey: CLE_PUBLIQUE, 'Content-Type': 'application/json' }, options.headers);
        if (jeton) entetes.Authorization = 'Bearer ' + jeton;
        const reponse = await fetch(URL_BASE + chemin, Object.assign({}, options, { headers: entetes, cache: 'no-store' }));
        const texte = await reponse.text();
        let corps = null;
        try { corps = texte ? JSON.parse(texte) : null; } catch (e) { /* réponse non JSON */ }
        if (!reponse.ok) {
            const erreur = new Error((corps && (corps.msg || corps.message || corps.error_description)) || ('HTTP ' + reponse.status));
            erreur.statut = reponse.status;
            throw erreur;
        }
        return corps;
    }
    function memoriserSession(r) {
        const s = {
            jeton: r.access_token,
            renouvellement: r.refresh_token,
            expire: Date.now() + (r.expires_in || 3600) * 1000,
            uid: r.user.id,
            email: r.user.email
        };
        ecrire(CLE_SESSION, s);
        return s;
    }
    async function jetonValide() {
        const s = session();
        if (!s) return null;
        if (Date.now() < s.expire - 60000) return s.jeton;
        try {
            const r = await appel('/auth/v1/token?grant_type=refresh_token',
                { method: 'POST', body: JSON.stringify({ refresh_token: s.renouvellement }) });
            return memoriserSession(r).jeton;
        } catch (e) {
            if (e.statut === 400 || e.statut === 401 || e.statut === 403) {
                ecrire(CLE_SESSION, null);
                message = 'Reconnecte-toi pour reprendre la synchronisation.';
                return null;
            }
            throw e;
        }
    }

    /* ---------- Synchronisation ---------- */
    const ecranCalme = () => VUES_SANS_RISQUE_MAJ.includes(vueActuelle);

    async function synchroniser() {
        if (enCours || !session() || !ecranCalme()) return;
        enCours = true;
        aEnvoyer = false;
        message = '';
        rendre();
        try {
            const jeton = await jetonValide();
            if (!jeton) return;
            const uid = session().uid;
            const index = await appel('/rest/v1/fiches?select=id,modifiee_le,supprimee', { method: 'GET' }, jeton);

            let repere = lire(cleRepere(uid)) || {};
            const connues = Object.keys(repere);
            const disparues = connues.filter(id => !supports.some(s => s.id === id));
            // Sécurité : un appareil vidé (ou dont la lecture a échoué) ne doit
            // jamais effacer le compte. Des disparitions massives sont ignorées.
            if (connues.length && (supports.length === 0 || (disparues.length > 3 && disparues.length > connues.length / 2))) {
                disparues.forEach(id => { delete repere[id]; });
            }

            const distantes = new Map(index.map(l => [l.id, l]));
            const aLire = index.filter(l => !l.supprimee && (!repere[l.id] || repere[l.id].d !== l.modifiee_le)).map(l => l.id);
            const contenus = new Map();
            for (let i = 0; i < aLire.length; i += 20) {
                const liste = aLire.slice(i, i + 20).map(id => '"' + String(id).replace(/["\\]/g, '\\$&') + '"').join(',');
                const lignes = await appel('/rest/v1/fiches?select=id,contenu,modifiee_le&id=in.(' + encodeURIComponent(liste) + ')', { method: 'GET' }, jeton);
                lignes.forEach(l => contenus.set(l.id, l));
            }

            // L'élève a pu ouvrir une fiche pendant le téléchargement : on reporte.
            if (!ecranCalme() || !session()) { aEnvoyer = true; return; }

            // Tout ce qui suit est calculé d'un bloc, sans attente.
            let modifie = false;
            const envois = [];
            const resultat = [];
            const presentes = new Set();
            supports.forEach(locale => {
                presentes.add(locale.id);
                const r = repere[locale.id];
                const d = distantes.get(locale.id);
                const changeIci = !r || empreinte(locale) !== r.h;
                const changeLaBas = d && (!r || d.modifiee_le !== r.d);
                if (d && d.supprimee && r && !changeIci) { // supprimée sur un autre appareil
                    delete repere[locale.id];
                    modifie = true;
                    return;
                }
                if (changeLaBas && contenus.has(locale.id)) {
                    const ligne = contenus.get(locale.id);
                    if (!changeIci) {
                        resultat.push(ligne.contenu);
                        repere[locale.id] = repereDe(ligne.contenu, ligne.modifiee_le);
                        modifie = true;
                        return;
                    }
                    const f = fusionner(locale, ligne.contenu, r);
                    resultat.push(f.fiche);
                    if (f.copie) { resultat.push(f.copie); envois.push({ fiche: f.copie }); }
                    if (empreinte(f.fiche) === empreinte(ligne.contenu)) repere[locale.id] = repereDe(f.fiche, ligne.modifiee_le);
                    else envois.push({ fiche: f.fiche });
                    if (empreinte(f.fiche) !== empreinte(locale) || f.copie) modifie = true;
                    return;
                }
                resultat.push(locale);
                if (changeIci || !d || d.supprimee) envois.push({ fiche: locale });
            });

            index.forEach(d => {
                if (presentes.has(d.id)) return;
                if (d.supprimee) { delete repere[d.id]; return; }
                const r = repere[d.id];
                if (r && r.d === d.modifiee_le) { envois.push({ supprimer: d.id }); return; } // supprimée ici
                const ligne = contenus.get(d.id);
                if (!ligne) return;
                resultat.push(ligne.contenu);
                repere[d.id] = repereDe(ligne.contenu, ligne.modifiee_le);
                modifie = true;
            });

            if (modifie) {
                supports = resultat;
                migrerVersPagesEtType(supports);
                ecritureInterne = true;
                try { await sauvegarderSupports(); } finally { ecritureInterne = false; }
                rafraichirEcran();
            }
            ecrire(cleRepere(uid), repere);

            for (const envoi of envois) {
                if (envoi.supprimer) {
                    await appel('/rest/v1/fiches?id=eq.' + encodeURIComponent(envoi.supprimer),
                        { method: 'PATCH', body: JSON.stringify({ supprimee: true }) }, jeton);
                    delete repere[envoi.supprimer];
                } else {
                    // Copie figée : la fiche peut être révisée pendant l'envoi.
                    const figee = JSON.parse(JSON.stringify(envoi.fiche));
                    const lignes = await appel('/rest/v1/fiches?on_conflict=user_id,id&select=id,modifiee_le', {
                        method: 'POST',
                        headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
                        body: JSON.stringify({ id: figee.id, contenu: figee, supprimee: false })
                    }, jeton);
                    repere[figee.id] = repereDe(figee, lignes[0].modifiee_le);
                }
                ecrire(cleRepere(uid), repere);
            }
            derniereSynchro = Date.now();
            ecrire('memo_compte_derniere_synchro', derniereSynchro);
        } catch (e) {
            aEnvoyer = true;
            message = navigator.onLine === false
                ? 'Hors connexion : les changements partiront au retour du réseau.'
                : 'Synchronisation impossible pour le moment. Tes fiches restent sur cet appareil.';
            console.warn('Synchronisation :', e);
        } finally {
            enCours = false;
            rendre();
        }
    }

    function planifier(delai) {
        if (!session()) return;
        clearTimeout(minuteur);
        minuteur = setTimeout(synchroniser, delai);
    }

    function rafraichirEcran() {
        if (vueActuelle === 'accueil') afficherAccueil();
        else if (vueActuelle === 'supports') afficherBibliotheque();
        else if (vueActuelle === 'agenda') rendreAgenda();
    }

    /* ---------- Connexion ---------- */
    async function connecter(evenement) {
        evenement.preventDefault();
        const champEmail = document.getElementById('compteEmail');
        const champMdp = document.getElementById('compteMdp');
        const email = champEmail.value.trim(), motDePasse = champMdp.value;
        if (!email || !motDePasse) { message = 'Écris ton adresse e-mail et ton mot de passe.'; rendre(); return; }
        const bouton = document.getElementById('compteBoutonConnexion');
        bouton.disabled = true;
        bouton.textContent = 'Connexion…';
        try {
            const r = await appel('/auth/v1/token?grant_type=password',
                { method: 'POST', body: JSON.stringify({ email: email, password: motDePasse }) });
            const proprietaire = lire(CLE_PROPRIETAIRE);
            if (proprietaire && proprietaire !== r.user.id && supports.length > 0 &&
                !confirm('Les fiches de cet appareil viennent d\'un autre compte.\n\nLes ajouter aussi à ce compte ?\n\n(« Annuler » abandonne la connexion, rien n\'est modifié.)')) {
                message = 'Connexion abandonnée.';
                rendre();
                return;
            }
            memoriserSession(r);
            ecrire(CLE_PROPRIETAIRE, r.user.id);
            champMdp.value = '';
            message = '';
            synchroniser();
        } catch (e) {
            message = e.statut === 400
                ? 'Adresse e-mail ou mot de passe incorrect.'
                : 'Connexion impossible. Vérifie le réseau et réessaie.';
        } finally {
            bouton.disabled = false;
            bouton.textContent = 'Se connecter';
            rendre();
        }
    }

    async function deconnecter() {
        const s = session();
        if (!s) return;
        if (!confirm('Se déconnecter ?\n\nTes fiches restent sur cet appareil.')) return;
        ecrire(CLE_SESSION, null);
        clearTimeout(minuteur);
        message = '';
        rendre();
        try { await appel('/auth/v1/logout?scope=local', { method: 'POST' }, s.jeton); } catch (e) { /* tant pis */ }
    }

    /* ---------- Affichage dans les Réglages ---------- */
    function texteDate() {
        const t = derniereSynchro || lire('memo_compte_derniere_synchro');
        if (!t) return 'Pas encore synchronisé';
        const minutes = Math.round((Date.now() - t) / 60000);
        if (minutes < 1) return 'Dernière synchronisation : à l\'instant';
        if (minutes < 60) return 'Dernière synchronisation : il y a ' + minutes + ' min';
        return 'Dernière synchronisation : le ' + new Date(t).toLocaleDateString('fr-FR');
    }
    function rendre() {
        const formulaire = document.getElementById('compteFormulaire');
        const connecte = document.getElementById('compteConnecte');
        if (!formulaire || !connecte) return;
        const s = session();
        // Le cadre reste caché tant qu'on ne l'a pas fait apparaître sur cet appareil.
        document.getElementById('blocCompte').style.display = s || lire(CLE_VISIBLE) ? '' : 'none';
        formulaire.style.display = s ? 'none' : '';
        connecte.style.display = s ? '' : 'none';
        document.getElementById('compteMessage').textContent = message;
        if (!s) return;
        document.getElementById('compteAdresse').textContent = s.email;
        const etat = document.getElementById('compteEtat');
        etat.textContent = enCours ? '⏳ Synchronisation…' : (message ? '⚠️ En attente' : (derniereSynchro ? '✓ Fiches à jour' : ''));
        document.getElementById('compteDate').textContent = texteDate();
        document.getElementById('compteSynchroniser').disabled = enCours;
    }

    /* ---------- Geste secret : 5 touchers sur le titre « Réglages » ---------- */
    let touchers = [];
    function toucherTitre() {
        if (vueActuelle !== 'reglages' || session()) return;
        const maintenant = Date.now();
        touchers = touchers.filter(t => maintenant - t < 3000).concat(maintenant);
        if (touchers.length < 5) return;
        touchers = [];
        const visible = !lire(CLE_VISIBLE);
        ecrire(CLE_VISIBLE, visible ? true : null);
        message = '';
        rendre();
        afficherToastMsg(visible ? '👤 « Mon compte » affiché' : '« Mon compte » masqué', 2000);
    }

    /* ---------- Branchements avec l'application ---------- */
    window.compte = {
        demarrer() {
            const titre = document.getElementById('titreHeader');
            titre.style.touchAction = 'manipulation'; // pas de zoom au double toucher
            titre.style.userSelect = titre.style.webkitUserSelect = 'none';
            titre.addEventListener('click', toucherTitre);
            document.getElementById('compteFormulaire').addEventListener('submit', connecter);
            document.getElementById('compteSynchroniser').addEventListener('click', synchroniser);
            document.getElementById('compteDeconnexion').addEventListener('click', deconnecter);
            window.addEventListener('online', () => planifier(500));
            document.addEventListener('visibilitychange', () => planifier(500));
            rendre();
            planifier(500);
        },
        apresSauvegarde() {
            if (ecritureInterne) return;
            aEnvoyer = true;
            planifier(5000);
        },
        changementDeVue() {
            rendre();
            if (ecranCalme() && (aEnvoyer || Date.now() - derniereSynchro > 60000)) planifier(800);
        }
    };
})();
