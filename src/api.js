/**
 * ============================================================
 *  api.js — Module d'intégration avec l'API Scryfall
 *
 *  Endpoints utilisés :
 *   - /cards/named?fuzzy=  → recherche par nom exact (single)
 *   - /cards/search?q=     → recherche paginée (multi)
 *   - /cards/search?q=set: → navigation par extension/set
 *
 *  Scryfall impose un rate-limit de 50-100ms entre requêtes.
 *  On respecte ça via le debounce côté main.js (400ms).
 * ============================================================
 */

/** URLs de base de l'API Scryfall */
const SCRYFALL_NAMED = 'https://api.scryfall.com/cards/named';
const SCRYFALL_SEARCH = 'https://api.scryfall.com/cards/search';

/* ============================================================
 *  HELPERS
 * ============================================================ */

/**
 * Extrait l'URL d'image haute résolution depuis les données Scryfall.
 * Gère les cartes standard et double-face (card_faces).
 *
 * @param {Object} cardData — Données brutes Scryfall d'une carte
 * @returns {string|null} URL de l'image ou null si absente
 */
function extraireImageUrl(cardData) {
  // Cas standard : image_uris directement sur la carte
  if (cardData.image_uris) {
    return cardData.image_uris.png
      || cardData.image_uris.large
      || cardData.image_uris.normal
      || null;
  }

  // Cas double-face : images sur chaque face
  if (cardData.card_faces && cardData.card_faces[0]?.image_uris) {
    const face = cardData.card_faces[0].image_uris;
    return face.png || face.large || face.normal || null;
  }

  return null;
}

/**
 * Extrait l'URL d'image en taille "normal" pour les vignettes de grille.
 * Plus légère que la version PNG haute résolution.
 *
 * @param {Object} cardData — Données brutes Scryfall d'une carte
 * @returns {string|null} URL de la vignette ou null
 */
function extraireImageVignette(cardData) {
  if (cardData.image_uris) {
    return cardData.image_uris.normal
      || cardData.image_uris.large
      || null;
  }

  if (cardData.card_faces && cardData.card_faces[0]?.image_uris) {
    const face = cardData.card_faces[0].image_uris;
    return face.normal || face.large || null;
  }

  return null;
}

/**
 * Formatte les données brutes Scryfall en objet carte simplifié.
 *
 * @param {Object} cardData — Données brutes Scryfall
 * @returns {Object} Objet carte simplifié
 */
function formaterCarte(cardData) {
  return {
    id: cardData.id,
    name: cardData.name,
    type: cardData.type_line || '',
    set: cardData.set_name || '',
    setCode: cardData.set || '',
    rarity: cardData.rarity || '',
    imageUrl: extraireImageUrl(cardData),
    imageVignette: extraireImageVignette(cardData),
  };
}

/**
 * Gère les erreurs de réponse Scryfall.
 *
 * @param {Response} response — Réponse HTTP
 * @param {string} contexte — Message de contexte pour l'erreur
 * @throws {Error} Avec un message utilisateur clair
 */
async function gererErreurReponse(response, contexte) {
  const erreurData = await response.json().catch(() => null);

  if (response.status === 404) {
    throw new Error(
      erreurData?.details || `${contexte} — Aucun résultat trouvé.`
    );
  }

  throw new Error(
    `Erreur Scryfall (${response.status}) : ${erreurData?.details || 'Erreur inconnue.'}`
  );
}

/* ============================================================
 *  RECHERCHE PAR NOM EXACT (fuzzy) — carte unique
 * ============================================================ */

/**
 * Recherche une carte MTG par son nom exact via l'API Scryfall.
 * Utilise le paramètre "fuzzy" pour tolérer les fautes de frappe.
 *
 * @param {string} cardName — Le nom de la carte à rechercher
 * @returns {Promise<Object>} Les données formatées de la carte
 * @throws {Error} Si la carte n'est pas trouvée ou erreur réseau
 */
export async function rechercherCarte(cardName) {
  const url = `${SCRYFALL_NAMED}?fuzzy=${encodeURIComponent(cardName)}`;

  try {
    const response = await fetch(url);

    if (!response.ok) {
      await gererErreurReponse(response, `Carte introuvable : « ${cardName} »`);
    }

    const data = await response.json();
    const carte = formaterCarte(data);

    if (!carte.imageUrl) {
      throw new Error('Aucune image disponible pour cette carte.');
    }

    return carte;
  } catch (erreur) {
    if (erreur instanceof TypeError && erreur.message.includes('fetch')) {
      throw new Error('Erreur réseau. Vérifiez votre connexion Internet.');
    }
    throw erreur;
  }
}

/* ============================================================
 *  RECHERCHE PAGINÉE — multiple cartes
 * ============================================================ */

/**
 * Recherche des cartes MTG par nom avec résultats paginés.
 * Utilise l'endpoint /cards/search de Scryfall.
 *
 * @param {string} query — Terme de recherche
 * @param {number} [page=1] — Numéro de page (1-indexed)
 * @returns {Promise<{cards: Object[], hasMore: boolean, totalCards: number, page: number}>}
 * @throws {Error} Si aucun résultat ou erreur réseau
 */
export async function rechercherCartes(query, page = 1) {
  // Scryfall search syntax : on cherche par nom
  const q = encodeURIComponent(query);
  const url = `${SCRYFALL_SEARCH}?q=${q}&page=${page}&unique=cards&order=name`;

  try {
    const response = await fetch(url);

    if (!response.ok) {
      await gererErreurReponse(response, `Recherche « ${query} »`);
    }

    const data = await response.json();

    // Formater toutes les cartes, filtrer celles sans image
    const cards = data.data
      .map(formaterCarte)
      .filter(c => c.imageVignette !== null);

    return {
      cards,
      hasMore: data.has_more || false,
      totalCards: data.total_cards || cards.length,
      page,
    };
  } catch (erreur) {
    if (erreur instanceof TypeError && erreur.message.includes('fetch')) {
      throw new Error('Erreur réseau. Vérifiez votre connexion Internet.');
    }
    throw erreur;
  }
}

/* ============================================================
 *  NAVIGATION PAR EXTENSION / SET
 * ============================================================ */

/**
 * Récupère les cartes d'une extension (set) avec pagination.
 *
 * @param {string} setCode — Code de l'extension (ex: "lea", "mh2", "one")
 * @param {number} [page=1] — Numéro de page
 * @returns {Promise<{cards: Object[], hasMore: boolean, totalCards: number, page: number}>}
 * @throws {Error} Si l'extension n'existe pas ou erreur réseau
 */
export async function rechercherCartesParExtension(setCode, page = 1) {
  const q = encodeURIComponent(`set:${setCode}`);
  const url = `${SCRYFALL_SEARCH}?q=${q}&page=${page}&unique=cards&order=set`;

  try {
    const response = await fetch(url);

    if (!response.ok) {
      await gererErreurReponse(response, `Extension « ${setCode} »`);
    }

    const data = await response.json();

    const cards = data.data
      .map(formaterCarte)
      .filter(c => c.imageVignette !== null);

    return {
      cards,
      hasMore: data.has_more || false,
      totalCards: data.total_cards || cards.length,
      page,
    };
  } catch (erreur) {
    if (erreur instanceof TypeError && erreur.message.includes('fetch')) {
      throw new Error('Erreur réseau. Vérifiez votre connexion Internet.');
    }
    throw erreur;
  }
}
