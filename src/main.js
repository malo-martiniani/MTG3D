/**
 * ============================================================
 *  main.js — Point d'entrée de l'application MTG 3D
 *
 *  Orchestre l'interface utilisateur, les appels API et la scène 3D.
 *  La scène Three.js est initialisée UNE SEULE FOIS.
 *  Chaque recherche met uniquement à jour la texture du mesh existant.
 * ============================================================
 */

import './style.css';
import { rechercherCarte } from './api.js';
import { initialiserScene, mettreAJourTexture } from './scene.js';

/* ============================================================
 *  RÉFÉRENCES DOM
 * ============================================================ */

const formulaire    = document.getElementById('search-form');
const champRecherche = document.getElementById('search-input');
const boutonRecherche = document.getElementById('search-btn');
const indicateurChargement = document.getElementById('loader');
const messageErreur = document.getElementById('error-message');
const texteErreur   = document.getElementById('error-text');
const infoCarte     = document.getElementById('card-info');
const nomCarte      = document.getElementById('card-name');
const typeCarte     = document.getElementById('card-type');
const conteneurCanvas = document.getElementById('canvas-container');

/* ============================================================
 *  INITIALISATION DE LA SCÈNE THREE.JS
 *  Appelée une seule fois au chargement (ref: scene.js)
 * ============================================================ */

initialiserScene(conteneurCanvas);

/* ============================================================
 *  GESTION DE L'INTERFACE UTILISATEUR
 * ============================================================ */

/**
 * Affiche l'indicateur de chargement et masque les autres éléments.
 */
function afficherChargement() {
  indicateurChargement.classList.remove('hidden');
  messageErreur.classList.add('hidden');
  infoCarte.classList.add('hidden');
  boutonRecherche.disabled = true;
}

/**
 * Masque l'indicateur de chargement.
 */
function masquerChargement() {
  indicateurChargement.classList.add('hidden');
  boutonRecherche.disabled = false;
}

/**
 * Affiche un message d'erreur à l'utilisateur.
 * @param {string} message — Le texte de l'erreur à afficher
 */
function afficherErreur(message) {
  texteErreur.textContent = message;
  messageErreur.classList.remove('hidden');
  infoCarte.classList.add('hidden');

  // Animation de secousse (re-déclenchement via reflow)
  messageErreur.style.animation = 'none';
  messageErreur.offsetHeight; // Force le reflow
  messageErreur.style.animation = '';
}

/**
 * Affiche les informations de la carte trouvée.
 * @param {string} nom — Le nom de la carte
 * @param {string} type — Le type de la carte (ex: "Legendary Artifact")
 */
function afficherInfoCarte(nom, type) {
  nomCarte.textContent = nom;
  typeCarte.textContent = type;
  infoCarte.classList.remove('hidden');
  messageErreur.classList.add('hidden');

  // Re-déclencher l'animation d'apparition
  infoCarte.style.animation = 'none';
  infoCarte.offsetHeight;
  infoCarte.style.animation = '';
}

/* ============================================================
 *  GESTIONNAIRE DE RECHERCHE
 * ============================================================ */

/**
 * Gère la soumission du formulaire de recherche.
 * 1. Valide l'entrée
 * 2. Appelle l'API Scryfall
 * 3. Met à jour la texture du mesh existant (pas de recréation de scène)
 *
 * @param {SubmitEvent} evenement
 */
async function gererRecherche(evenement) {
  evenement.preventDefault();

  const requete = champRecherche.value.trim();

  // Validation : champ non vide
  if (!requete) {
    afficherErreur('Veuillez entrer un nom de carte.');
    return;
  }

  afficherChargement();

  try {
    // 1. Recherche via l'API Scryfall (ref: api.js)
    const carte = await rechercherCarte(requete);

    // 2. Mise à jour de la texture SANS recréer la scène (ref: scene.js)
    //    Performance : seule la texture du mesh est remplacée
    await mettreAJourTexture(carte.imageUrl);

    // 3. Affichage des informations de la carte
    afficherInfoCarte(carte.name, carte.type);

  } catch (erreur) {
    // Gestion élégante des erreurs (carte introuvable, réseau, etc.)
    afficherErreur(erreur.message);
  } finally {
    masquerChargement();
  }
}

/* ============================================================
 *  ÉCOUTEURS D'ÉVÉNEMENTS
 * ============================================================ */

formulaire.addEventListener('submit', gererRecherche);

// Focus automatique sur le champ de recherche au chargement
champRecherche.focus();
