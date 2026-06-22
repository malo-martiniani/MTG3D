/**
 * ============================================================
 *  api.js — Module d'intégration avec l'API Scryfall
 *  Gère la recherche de cartes et l'extraction des données.
 * ============================================================
 */

/** URL de base de l'API Scryfall */
const SCRYFALL_BASE = 'https://api.scryfall.com/cards/named';

/**
 * Recherche une carte MTG par son nom exact via l'API Scryfall.
 * Utilise le paramètre "fuzzy" pour tolérer les fautes de frappe légères.
 * 
 * @param {string} cardName — Le nom de la carte à rechercher
 * @returns {Promise<{name: string, type: string, imageUrl: string}>} 
 *          Les données essentielles de la carte
 * @throws {Error} Si la carte n'est pas trouvée ou en cas d'erreur réseau
 */
export async function rechercherCarte(cardName) {
  // Construction de l'URL avec encodage correct du nom
  const url = `${SCRYFALL_BASE}?fuzzy=${encodeURIComponent(cardName)}`;

  try {
    const response = await fetch(url);

    // Gestion des erreurs HTTP
    if (!response.ok) {
      const erreurData = await response.json().catch(() => null);

      if (response.status === 404) {
        throw new Error(
          erreurData?.details || `Carte introuvable : « ${cardName} ». Vérifiez l'orthographe.`
        );
      }

      throw new Error(
        `Erreur Scryfall (${response.status}) : ${erreurData?.details || 'Erreur inconnue.'}`
      );
    }

    const data = await response.json();

    // Extraction de l'URL de l'image haute résolution
    // Priorité : image_uris.png > image_uris.large > image_uris.normal
    // Certaines cartes (double-face) ont leurs images dans card_faces
    let imageUrl = null;

    if (data.image_uris) {
      imageUrl = data.image_uris.png || data.image_uris.large || data.image_uris.normal;
    } else if (data.card_faces && data.card_faces[0]?.image_uris) {
      // Pour les cartes double-face, on prend la face avant
      const face = data.card_faces[0].image_uris;
      imageUrl = face.png || face.large || face.normal;
    }

    if (!imageUrl) {
      throw new Error('Aucune image disponible pour cette carte.');
    }

    return {
      name: data.name,
      type: data.type_line || '',
      imageUrl,
    };
  } catch (erreur) {
    // Distinguer les erreurs réseau des erreurs API
    if (erreur instanceof TypeError && erreur.message.includes('fetch')) {
      throw new Error('Erreur réseau. Vérifiez votre connexion Internet.');
    }
    throw erreur;
  }
}
