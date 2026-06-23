/**
 * ============================================================
 *  scene.js — Module de la scène Three.js
 *
 *  Référence les skills :
 *   - threejs-fundamentals : boilerplate Scène/Caméra/Renderer
 *   - threejs-textures     : chargement & configuration des textures
 *   - threejs-materials    : ShaderMaterial, DoubleSide, uniforms
 *   - threejs-interaction  : suivi souris NDC, lerp lissé
 *   - threejs-shaders      : GLSL custom, FBM noise, Fresnel
 *
 *  Architecture : la scène est initialisée UNE SEULE FOIS.
 *  À chaque inspection, seule la texture du mesh est mise à jour.
 * ============================================================
 */

import * as THREE from 'three';

/* ============================================================
 *  CONSTANTES & DIMENSIONS
 * ============================================================ */

/** Ratio standard d'une carte MTG : 2.5 x 3.5 pouces */
const CARD_WIDTH = 2.5;
const CARD_HEIGHT = 3.5;

/** Intensité maximale de l'inclinaison en radians (plus grand = plus dramatique) */
const MAX_TILT = 0.35;

/**
 * Facteur de lissage pour l'interpolation (Lerp).
 * Augmenté de 0.065 → 0.18 pour un suivi plus réactif (snappy).
 * 1.0 = instantané, 0.0 = immobile. 0.18 donne un bon équilibre
 * entre réactivité et fluidité.
 */
const LERP_FACTOR = 0.18;

/* ============================================================
 *  SHADERS GLSL — Effet Holographique Organique
 *
 *  Réécriture complète : le pattern de bandes diagonales linéaires
 *  est remplacé par du bruit FBM multi-octave pour un rendu
 *  organique et diffusé, plus proche d'un vrai foil MTG.
 *
 *  Ref: threejs-shaders skill
 * ============================================================ */

/**
 * Vertex Shader — Transmet UV, position monde et normale.
 */
const vertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;

  void main() {
    vUv = uv;
    vWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

/**
 * Fragment Shader — Effet Foil Organique
 *
 * L'effet se compose de :
 *  1. Bruit FBM (Fractional Brownian Motion) multi-octave pour des motifs
 *     organiques fluides au lieu de bandes droites
 *  2. Palette de couleurs iridescentes basée sur cos() pour un spectre
 *     arc-en-ciel doux et naturel
 *  3. Cellules Voronoi simplifiées pour un effet de caustiques lumineuses
 *  4. Fresnel quadratique (plus doux que cubique) pour la brillance de bord
 *  5. Animation temporelle subtile (flux lent, pas de pulsation)
 */
const fragmentShader = /* glsl */ `
  uniform sampler2D uTexture;
  uniform float uTime;
  uniform vec2 uTilt;
  uniform float uShowBack;
  uniform sampler2D uBackTexture;

  varying vec2 vUv;
  varying vec3 vWorldPosition;
  varying vec3 vNormal;

  /* ---- Bruit de valeur (hash) ---- */
  float hash21(vec2 p) {
    p = fract(p * vec2(233.34, 851.73));
    p += dot(p, p + 23.45);
    return fract(p.x * p.y);
  }

  /* ---- Bruit de valeur 2D lissé ---- */
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    // Interpolation cubique (Hermite) pour du lissage naturel
    vec2 u = f * f * (3.0 - 2.0 * f);

    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));

    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  /**
   * FBM (Fractional Brownian Motion) — bruit multi-octave.
   * Superpose 4 octaves à des fréquences et amplitudes décroissantes
   * pour obtenir un motif organique riche en détails.
   */
  float fbm(vec2 p) {
    float val = 0.0;
    float amp = 0.5;
    float freq = 1.0;
    // Matrice de rotation entre octaves pour casser la répétition
    mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);

    for (int i = 0; i < 4; i++) {
      val += amp * noise(p * freq);
      p = rot * p;
      freq *= 2.1;
      amp *= 0.48;
    }
    return val;
  }

  /**
   * Palette iridescente basée sur cos().
   * Produit un spectre arc-en-ciel doux et continu,
   * plus naturel que la conversion HSL linéaire.
   *
   * Formule : color = a + b * cos(2π * (c * t + d))
   * Ref: Inigo Quilez — cosine color palettes
   */
  vec3 paletteIridescente(float t) {
    // Coefficients ajustés pour un spectre foil MTG (violet → bleu → cyan → vert → or)
    vec3 a = vec3(0.5, 0.5, 0.5);
    vec3 b = vec3(0.5, 0.5, 0.5);
    vec3 c = vec3(1.0, 1.0, 1.0);
    vec3 d = vec3(0.00, 0.33, 0.67);
    return a + b * cos(6.28318 * (c * t + d));
  }

  /**
   * Voronoi simplifié — génère des cellules organiques
   * pour un effet de caustiques lumineuses naturelles.
   */
  float voronoi(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    float minDist = 1.0;

    for (int y = -1; y <= 1; y++) {
      for (int x = -1; x <= 1; x++) {
        vec2 voisin = vec2(float(x), float(y));
        // Point aléatoire dans la cellule voisine
        vec2 point = vec2(hash21(i + voisin), hash21(i + voisin + 100.0));
        // Animation lente du point
        point = 0.5 + 0.5 * sin(uTime * 0.15 + 6.28 * point);
        vec2 diff = voisin + point - f;
        float dist = length(diff);
        minDist = min(minDist, dist);
      }
    }
    return minDist;
  }

  void main() {
    // --- Choix de la face (avant / arrière) ---
    vec2 uvCarte = vUv;
    if (uShowBack > 0.5) {
      uvCarte.x = 1.0 - uvCarte.x;
    }

    vec4 couleurTexture = uShowBack > 0.5
      ? texture2D(uBackTexture, uvCarte)
      : texture2D(uTexture, uvCarte);

    // --- Effet holographique organique (face avant uniquement) ---
    if (uShowBack < 0.5) {
      // Coordonnées déformées par le tilt pour que le motif réagisse
      vec2 uvDeforme = vUv + uTilt * 0.3;
      float temps = uTime * 0.12;

      // 1. Bruit FBM — motif organique macro (grandes volutes)
      float bruitMacro = fbm(uvDeforme * 3.0 + temps);

      // 2. Bruit FBM — motif moyen (détails intermédiaires)
      float bruitMoyen = fbm(uvDeforme * 7.0 - temps * 0.7 + bruitMacro);

      // 3. Voronoi — cellules de caustiques lumineuses
      float cellules = voronoi(uvDeforme * 5.0 + vec2(bruitMacro * 0.5));
      float caustiques = smoothstep(0.0, 0.6, cellules);

      // 4. Teinte iridescente — dépend du tilt, de la position et du bruit
      float teinte = bruitMacro * 0.6
                   + bruitMoyen * 0.3
                   + dot(uTilt, vec2(0.7, 0.5)) * 1.5
                   + vUv.x * 0.3 + vUv.y * 0.2;

      vec3 couleurFoil = paletteIridescente(teinte);

      // 5. Micro-brillances — fines particules métalliques
      float microGrain = noise(vUv * 120.0 + temps * 2.0);
      float etincelles = smoothstep(0.72, 0.95, microGrain) * 0.4;

      // 6. Masque de combinaison — mélange bruit + caustiques
      float masqueFoil = bruitMoyen * 0.5 + caustiques * 0.4 + etincelles;
      masqueFoil = smoothstep(0.15, 0.85, masqueFoil);

      // 7. Intensité globale basée sur l'angle d'inclinaison
      float angleTilt = length(uTilt);
      float intensite = smoothstep(0.02, 0.45, angleTilt) * 0.55;

      // 8. Fresnel quadratique — brillance plus douce sur les bords
      vec3 viewDir = normalize(cameraPosition - vWorldPosition);
      float fresnel = pow(1.0 - max(0.0, dot(viewDir, vNormal)), 2.0);
      fresnel *= 0.25;

      // Combinaison finale : texture + overlay holographique organique
      vec3 foilOverlay = couleurFoil * masqueFoil;
      couleurTexture.rgb = mix(
        couleurTexture.rgb,
        couleurTexture.rgb + foilOverlay,
        intensite + fresnel
      );

      // Boost subtil de luminosité sur les reflets Fresnel
      couleurTexture.rgb += vec3(fresnel * 0.1);
    }

    gl_FragColor = couleurTexture;
  }
`;

/* ============================================================
 *  VARIABLES DU MODULE
 * ============================================================ */

/** @type {THREE.Scene} */
let scene;
/** @type {THREE.PerspectiveCamera} */
let camera;
/** @type {THREE.WebGLRenderer} */
let renderer;
/** @type {THREE.Mesh} */
let carteMesh;
/** @type {THREE.ShaderMaterial} */
let carteMaterial;
/** @type {THREE.TextureLoader} */
let textureLoader;
/** @type {THREE.Texture|null} — Texture actuelle de la face avant */
let textureFaceAvant = null;
/** @type {THREE.Texture} — Texture du dos de la carte */
let textureDosCarte;
/** @type {THREE.Timer} */
let minuterie;

/** Flag : la scène est-elle initialisée ? */
let sceneInitialisee = false;

/** Position courante et cible de la souris en NDC (-1 à 1) */
const souris = { x: 0, y: 0 };
const sourisCible = { x: 0, y: 0 };

/* ============================================================
 *  INITIALISATION DE LA SCÈNE
 *
 *  Ref: threejs-fundamentals skill
 * ============================================================ */

/**
 * Initialise la scène Three.js complète.
 * Appelée une seule fois au démarrage de l'application.
 *
 * @param {HTMLElement} conteneur — L'élément DOM contenant le canvas
 */
export function initialiserScene(conteneur) {
  if (sceneInitialisee) return;

  // --- Scène ---
  scene = new THREE.Scene();
  scene.background = null;

  // --- Caméra perspective (ref: threejs-fundamentals) ---
  camera = new THREE.PerspectiveCamera(
    45,
    window.innerWidth / window.innerHeight,
    0.1,
    100
  );
  camera.position.set(0, 0, 6);
  camera.lookAt(0, 0, 0);

  // --- Renderer WebGL (ref: threejs-fundamentals) ---
  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance'
  });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;
  conteneur.appendChild(renderer.domElement);

  // --- Éclairage (ref: threejs-fundamentals) ---
  const lumiereAmbiante = new THREE.AmbientLight(0xffffff, 0.6);
  scene.add(lumiereAmbiante);

  const lumierePrincipale = new THREE.DirectionalLight(0xffffff, 0.8);
  lumierePrincipale.position.set(3, 4, 5);
  scene.add(lumierePrincipale);

  const lumiereAppoint = new THREE.DirectionalLight(0xd4c4ff, 0.3);
  lumiereAppoint.position.set(-3, 2, 3);
  scene.add(lumiereAppoint);

  // --- Chargement des textures (ref: threejs-textures) ---
  textureLoader = new THREE.TextureLoader();

  textureDosCarte = textureLoader.load('/textures/card-back.png');
  textureDosCarte.colorSpace = THREE.SRGBColorSpace;
  textureDosCarte.minFilter = THREE.LinearMipmapLinearFilter;
  textureDosCarte.magFilter = THREE.LinearFilter;
  textureDosCarte.generateMipmaps = true;

  // --- Création du mesh de la carte ---
  creerCarteMesh();

  // --- Minuterie pour les animations (Timer r183) ---
  minuterie = new THREE.Timer();

  // --- Gestion du redimensionnement ---
  window.addEventListener('resize', gererRedimensionnement);

  // --- Suivi de la souris (ref: threejs-interaction) ---
  window.addEventListener('mousemove', gererMouvementSouris);
  window.addEventListener('touchmove', gererTouchMove, { passive: true });

  // --- Lancement de la boucle de rendu ---
  renderer.setAnimationLoop(boucleAnimation);

  sceneInitialisee = true;
}

/* ============================================================
 *  CRÉATION DU MESH
 * ============================================================ */

/**
 * Crée le mesh plan de la carte MTG avec le ShaderMaterial holographique.
 */
function creerCarteMesh() {
  const geometrie = new THREE.PlaneGeometry(CARD_WIDTH, CARD_HEIGHT, 1, 1);

  const textureVide = new THREE.Texture();
  textureVide.needsUpdate = true;

  carteMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTexture:     { value: textureVide },
      uBackTexture: { value: textureDosCarte },
      uTime:        { value: 0 },
      uTilt:        { value: new THREE.Vector2() },
      uShowBack:    { value: 0.0 },
    },
    vertexShader,
    fragmentShader,
    side: THREE.DoubleSide,
    transparent: true,
  });

  carteMesh = new THREE.Mesh(geometrie, carteMaterial);
  scene.add(carteMesh);

  // Invisible tant qu'aucune image n'est chargée
  carteMesh.visible = false;
}

/* ============================================================
 *  CONTRÔLE DE VISIBILITÉ — appelé par main.js
 * ============================================================ */

/**
 * Affiche la carte dans la scène (mode inspection).
 */
export function afficherCarte() {
  carteMesh.visible = true;
}

/**
 * Masque la carte (retour à la grille).
 * Réinitialise l'inclinaison pour un état propre.
 */
export function masquerCarte() {
  carteMesh.visible = false;
  carteMesh.rotation.set(0, 0, 0);
  souris.x = 0;
  souris.y = 0;
  sourisCible.x = 0;
  sourisCible.y = 0;
}

/* ============================================================
 *  MISE À JOUR DE LA TEXTURE
 *
 *  Ref: threejs-textures skill (dispose, colorSpace, anisotropy)
 * ============================================================ */

/**
 * Charge une nouvelle image de carte et l'applique au mesh existant.
 * Ne recrée PAS la scène.
 *
 * @param {string} imageUrl — URL de l'image haute résolution
 * @returns {Promise<void>}
 */
export function mettreAJourTexture(imageUrl) {
  return new Promise((resolve, reject) => {
    textureLoader.load(
      imageUrl,
      (nouvelleTexture) => {
        // Configuration (ref: threejs-textures skill)
        nouvelleTexture.colorSpace = THREE.SRGBColorSpace;
        nouvelleTexture.minFilter = THREE.LinearMipmapLinearFilter;
        nouvelleTexture.magFilter = THREE.LinearFilter;
        nouvelleTexture.generateMipmaps = true;
        nouvelleTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();

        // Libération de l'ancienne texture (ref: dispose pattern)
        if (textureFaceAvant && textureFaceAvant.image) {
          textureFaceAvant.dispose();
        }

        textureFaceAvant = nouvelleTexture;
        carteMaterial.uniforms.uTexture.value = nouvelleTexture;

        // Afficher et réinitialiser la rotation
        carteMesh.visible = true;
        carteMesh.rotation.set(0, 0, 0);

        resolve();
      },
      undefined,
      (erreur) => {
        reject(new Error('Impossible de charger l\'image de la carte.'));
      }
    );
  });
}

/* ============================================================
 *  GESTION DES ÉVÉNEMENTS (ref: threejs-interaction)
 * ============================================================ */

/**
 * Met à jour la position cible de la souris en NDC.
 * @param {MouseEvent} ev
 */
function gererMouvementSouris(ev) {
  sourisCible.x = (ev.clientX / window.innerWidth) * 2 - 1;
  sourisCible.y = -(ev.clientY / window.innerHeight) * 2 + 1;
}

/**
 * Support tactile pour l'effet tilt.
 * @param {TouchEvent} ev
 */
function gererTouchMove(ev) {
  if (ev.touches.length === 1) {
    const touch = ev.touches[0];
    sourisCible.x = (touch.clientX / window.innerWidth) * 2 - 1;
    sourisCible.y = -(touch.clientY / window.innerHeight) * 2 + 1;
  }
}

/**
 * Ajuste la caméra et le renderer lors du redimensionnement.
 */
function gererRedimensionnement() {
  const largeur = window.innerWidth;
  const hauteur = window.innerHeight;

  camera.aspect = largeur / hauteur;
  camera.updateProjectionMatrix();

  renderer.setSize(largeur, hauteur);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
}

/* ============================================================
 *  BOUCLE D'ANIMATION
 *
 *  Tilt snappier : LERP_FACTOR à 0.18 (était 0.065).
 *  Un seul lerp entre sourisCible → souris, puis application directe
 *  à la rotation. Plus de double-interpolation.
 * ============================================================ */

/**
 * Boucle de rendu principale.
 */
function boucleAnimation() {
  minuterie.update();
  const tempsEcoule = minuterie.getElapsed();

  // --- Interpolation lissée mais snappy (ref: threejs-interaction) ---
  souris.x = THREE.MathUtils.lerp(souris.x, sourisCible.x, LERP_FACTOR);
  souris.y = THREE.MathUtils.lerp(souris.y, sourisCible.y, LERP_FACTOR);

  if (carteMesh.visible) {
    // Application directe (un seul lerp, plus de double-interpolation)
    carteMesh.rotation.x = souris.y * MAX_TILT;
    carteMesh.rotation.y = souris.x * MAX_TILT;

    // --- Détection de la face visible ---
    const angleAbsoluY = Math.abs(carteMesh.rotation.y % (Math.PI * 2));
    const estFaceArriere = angleAbsoluY > Math.PI / 2 && angleAbsoluY < Math.PI * 1.5;
    carteMaterial.uniforms.uShowBack.value = estFaceArriere ? 1.0 : 0.0;

    // --- Mise à jour des uniforms du shader ---
    carteMaterial.uniforms.uTime.value = tempsEcoule;
    carteMaterial.uniforms.uTilt.value.set(souris.x, souris.y);
  }

  renderer.render(scene, camera);
}
