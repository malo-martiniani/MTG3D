/**
 * ============================================================
 *  main.js — Point d'entrée de l'application MTG 3D
 *
 *  Orchestre 3 modes :
 *   1. État vide    — écran d'accueil avec message
 *   2. Mode grille  — résultats de recherche en grille 4 colonnes
 *   3. Mode inspect — overlay 3D holographique d'une carte
 *
 *  La recherche est dynamique avec debounce (400ms).
 *  La scène Three.js est initialisée UNE SEULE FOIS.
 * ============================================================
 */

import './style.css';
import { rechercherCartes, rechercherCarte } from './api.js';
import { initialiserScene, mettreAJourTexture, afficherCarte, masquerCarte } from './scene.js';

/* ============================================================
 *  RÉFÉRENCES DOM
 * ============================================================ */

const champRecherche     = document.getElementById('search-input');
const spinnerRecherche   = document.getElementById('search-spinner');
const etatVide           = document.getElementById('empty-state');
const messageStatus      = document.getElementById('status-message');
const texteStatus        = document.getElementById('status-text');
const grilleDom          = document.getElementById('card-grid');
const paginationDom      = document.getElementById('pagination');
const btnPrecedent       = document.getElementById('btn-prev');
const btnSuivant         = document.getElementById('btn-next');
const infoPage           = document.getElementById('page-info');
const overlayInspection  = document.getElementById('inspection-overlay');
const conteneurCanvas    = document.getElementById('canvas-container');
const btnFermer          = document.getElementById('btn-close-inspection');
const backdropInspection = document.getElementById('inspection-backdrop');
const nomCarteDom        = document.getElementById('card-name');
const typeCarteDom       = document.getElementById('card-type');
const setCarteDom        = document.getElementById('card-set');

/* ============================================================
 *  ÉTAT DE L'APPLICATION
 * ============================================================ */

/** Requête de recherche courante */
let requeteCourante = '';
/** Page courante (1-indexed) */
let pageCourante = 1;
/** Résultats Scryfall complets */
let resultats = null;
/** Timer du debounce */
let debounceTimer = null;
/** Délai de debounce en millisecondes */
const DEBOUNCE_DELAY = 400;
/** Mode actuel : 'vide' | 'grille' | 'inspection' */
let modeActuel = 'vide';

/* ============================================================
 *  INITIALISATION DE LA SCÈNE THREE.JS
 * ============================================================ */

initialiserScene(conteneurCanvas);

/* ============================================================
 *  RECHERCHE DYNAMIQUE AVEC DEBOUNCE
 * ============================================================ */

/**
 * Gère la saisie dans le champ de recherche.
 * Déclenche une recherche après 400ms d'inactivité (debounce).
 */
champRecherche.addEventListener('input', () => {
  const requete = champRecherche.value.trim();

  // Annuler le debounce précédent
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }

  // Si le champ est vide, revenir à l'état initial
  if (!requete) {
    afficherEtatVide();
    return;
  }

  // Debounce : attendre 400ms avant de lancer la recherche
  debounceTimer = setTimeout(() => {
    lancerRecherche(requete, 1);
  }, DEBOUNCE_DELAY);
});

/**
 * Lance une recherche paginée via l'API Scryfall.
 *
 * @param {string} requete — Terme de recherche
 * @param {number} page — Numéro de page (1-indexed)
 */
async function lancerRecherche(requete, page) {
  requeteCourante = requete;
  pageCourante = page;

  // Afficher le spinner de chargement
  spinnerRecherche.classList.remove('hidden');
  masquerErreur();

  try {
    resultats = await rechercherCartes(requete, page);

    if (resultats.cards.length === 0) {
      afficherErreur(`Aucune carte trouvée pour « ${requete} ».`);
      viderGrille();
      paginationDom.classList.add('hidden');
      etatVide.classList.add('hidden');
      return;
    }

    // Afficher la grille de résultats
    afficherGrille(resultats.cards);
    afficherPagination(resultats);
    etatVide.classList.add('hidden');
    modeActuel = 'grille';

  } catch (erreur) {
    afficherErreur(erreur.message);
    viderGrille();
    paginationDom.classList.add('hidden');
  } finally {
    spinnerRecherche.classList.add('hidden');
  }
}

/* ============================================================
 *  GRILLE DE CARTES
 * ============================================================ */

/**
 * Affiche les cartes dans la grille 4 colonnes.
 * Chaque carte est une vignette cliquable avec nom et extension.
 *
 * @param {Object[]} cartes — Tableau d'objets carte
 */
function afficherGrille(cartes) {
  grilleDom.innerHTML = '';

  cartes.forEach((carte) => {
    const tile = document.createElement('div');
    tile.className = 'card-tile';
    tile.setAttribute('role', 'button');
    tile.setAttribute('tabindex', '0');
    tile.setAttribute('aria-label', `Inspecter ${carte.name}`);

    // Image de la vignette
    const img = document.createElement('img');
    img.className = 'card-tile-img';
    img.src = carte.imageVignette || '';
    img.alt = carte.name;
    img.loading = 'lazy';
    img.draggable = false;

    // Informations sous l'image
    const info = document.createElement('div');
    info.className = 'card-tile-info';

    const nom = document.createElement('p');
    nom.className = 'card-tile-name';
    nom.textContent = carte.name;

    const set = document.createElement('p');
    set.className = 'card-tile-set';
    set.textContent = carte.set;

    info.appendChild(nom);
    info.appendChild(set);
    tile.appendChild(img);
    tile.appendChild(info);

    // Clic → mode inspection 3D
    tile.addEventListener('click', () => entrerInspection(carte));
    tile.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        entrerInspection(carte);
      }
    });

    grilleDom.appendChild(tile);
  });

  // Re-déclencher l'animation de la grille
  grilleDom.style.animation = 'none';
  grilleDom.offsetHeight;
  grilleDom.style.animation = '';
}

/**
 * Vide la grille de cartes.
 */
function viderGrille() {
  grilleDom.innerHTML = '';
}

/* ============================================================
 *  PAGINATION
 * ============================================================ */

/**
 * Affiche les contrôles de pagination.
 *
 * @param {Object} resultats — Données paginées de l'API
 */
function afficherPagination(resultats) {
  // Nombre de cartes par page Scryfall (175 par défaut)
  const cartesParPage = resultats.cards.length;
  const totalPages = Math.ceil(resultats.totalCards / cartesParPage);

  // Si une seule page, masquer la pagination
  if (totalPages <= 1 && !resultats.hasMore) {
    paginationDom.classList.add('hidden');
    return;
  }

  paginationDom.classList.remove('hidden');

  // Afficher le numéro de page
  infoPage.textContent = `Page ${pageCourante}`;

  // État des boutons
  btnPrecedent.disabled = pageCourante <= 1;
  btnSuivant.disabled = !resultats.hasMore;
}

/**
 * Navigation vers la page précédente.
 */
btnPrecedent.addEventListener('click', () => {
  if (pageCourante > 1) {
    lancerRecherche(requeteCourante, pageCourante - 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
});

/**
 * Navigation vers la page suivante.
 */
btnSuivant.addEventListener('click', () => {
  if (resultats && resultats.hasMore) {
    lancerRecherche(requeteCourante, pageCourante + 1);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
});

/* ============================================================
 *  MODE INSPECTION 3D
 * ============================================================ */

/**
 * Entre en mode inspection pour une carte sélectionnée.
 * Affiche l'overlay 3D et charge la texture haute résolution.
 *
 * @param {Object} carte — L'objet carte avec imageUrl, name, type, set
 */
async function entrerInspection(carte) {
  modeActuel = 'inspection';

  // Afficher l'overlay
  overlayInspection.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  // Afficher les infos de la carte
  nomCarteDom.textContent = carte.name;
  typeCarteDom.textContent = carte.type;
  setCarteDom.textContent = carte.set;

  // Charger la texture haute résolution dans la scène
  try {
    const imageHR = carte.imageUrl || carte.imageVignette;
    await mettreAJourTexture(imageHR);
    afficherCarte();
  } catch (erreur) {
    console.error('Erreur chargement texture:', erreur);
  }
}

/**
 * Quitte le mode inspection et revient à la grille.
 */
function quitterInspection() {
  modeActuel = 'grille';

  overlayInspection.classList.add('hidden');
  document.body.style.overflow = '';

  masquerCarte();
}

// Bouton fermer
btnFermer.addEventListener('click', quitterInspection);

// Clic sur le fond pour fermer
backdropInspection.addEventListener('click', quitterInspection);

// Touche Échap pour fermer
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modeActuel === 'inspection') {
    quitterInspection();
  }
});

/* ============================================================
 *  GESTION DES ÉTATS UI
 * ============================================================ */

/**
 * Revient à l'état vide initial.
 */
function afficherEtatVide() {
  modeActuel = 'vide';
  requeteCourante = '';
  resultats = null;
  viderGrille();
  paginationDom.classList.add('hidden');
  masquerErreur();
  etatVide.classList.remove('hidden');
}

/**
 * Affiche un message d'erreur.
 * @param {string} message
 */
function afficherErreur(message) {
  texteStatus.textContent = message;
  messageStatus.classList.remove('hidden');
}

/**
 * Masque le message d'erreur.
 */
function masquerErreur() {
  messageStatus.classList.add('hidden');
}

/* ============================================================
 *  INITIALISATION
 * ============================================================ */

// Focus automatique sur le champ de recherche
champRecherche.focus();
