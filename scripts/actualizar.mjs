// Recopila noticias de la provincia de Segovia desde RSS y Google Noticias,
// las clasifica por pueblo, tema y relevancia, y actualiza public/datos.json.
import { XMLParser } from "fast-xml-parser";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { MUNICIPIOS, AMBIGUOS, ALIAS, BARRIOS_CAPITAL } from "./municipios.mjs";

const SALIDA = new URL("../public/datos.json", import.meta.url);
const DIAS_HISTORICO = 21;
const CACHE = new URL("../datos/analizadas.json", import.meta.url);
const HORAS_VENTANA = 72;          // se aceptan noticias publicadas en las últimas 72 h
const TZ = "Europe/Madrid";

/* ------------------------------------------------------------------ */
/* Fuentes                                                             */
/* ------------------------------------------------------------------ */
// Feeds directos de medios. Para cada uno se prueban varias direcciones y se usa la primera que funcione.
// Webs municipales con noticias activas en 2026 (encontradas revisando las 208 webs de ayuntamientos)
const AYUNTAMIENTOS_WEB = {"Aguilafuente": ["https://www.aguilafuente.es/home/-/asset_publisher/Sd1Q/rss"],"Arcones": ["https://www.arcones.es/home/-/asset_publisher/Sd1Q/rss"],"Ayllón": ["https://www.ayllon.es/home/-/asset_publisher/hr5A/rss"],"Bernardos": ["https://www.bernardos.es/feed/"],"Bernuy de Porreros": ["https://www.bernuydeporreros.es/home/-/asset_publisher/83tT/rss"],"Cantimpalos": ["https://www.cantimpalos.es/home/-/asset_publisher/KM33GUf3aML4/rss"],"Cedillo de la Torre": ["https://www.cedillodelatorre.es/home/-/asset_publisher/Sd1Q/rss"],"Chañe": ["https://www.chane.es/home/-/asset_publisher/Sd1Q/rss"],"Coca": ["https://www.coca.es/home/-/asset_publisher/Sd1Q/rss"],"Collado Hermoso": ["https://www.colladohermoso.es/home/-/asset_publisher/Sd1Q/rss"],"Duruelo": ["https://www.duruelo.es/home/-/asset_publisher/Sd1Q/rss"],"Escalona del Prado": ["https://www.escalonadelprado.es/home/-/asset_publisher/hr5A/rss"],"Espirdo": ["https://www.espirdo.es/home/-/asset_publisher/9AyG/rss"],"Fresno de Cantespino": ["https://www.fresnodecantespino.es/home/-/asset_publisher/r4Bp/rss"],"Fuente el Olmo de Fuentidueña": ["https://www.fuenteelolmodefuentiduena.es/home/-/asset_publisher/Sd1Q/rss"],"Fuentepelayo": ["https://www.fuentepelayo.es/home/-/asset_publisher/Sd1Q/rss"],"Fuenterrebollo": ["https://www.fuenterrebollo.es/home/-/asset_publisher/B92r/rss"],"Hontanares de Eresma": ["https://www.hontanaresdeeresma.es/home/-/asset_publisher/BwI6/rss"],"La Losa": ["https://www.lalosa.es/feed/"],"Labajos": ["https://www.labajos.es/home/-/asset_publisher/Sd1Q/rss"],"Lastras de Cuéllar": ["https://www.lastrasdecuellar.es/home/-/asset_publisher/ER3t/rss"],"Martín Muñoz de las Posadas": ["https://www.martinmunozdelasposadas.es/home/-/asset_publisher/u3LR/rss"],"Marugán": ["https://www.marugan.es/home/-/asset_publisher/1YZv/rss"],"Mozoncillo": ["https://www.mozoncillo.es/home/-/asset_publisher/hr5A/rss"],"Muñopedro": ["https://www.munopedro.es/home/-/asset_publisher/Sd1Q/rss"],"Nava de la Asunción": ["https://navadelaasuncion.org/feed/"],"Navafría": ["https://www.navafria.es/home/-/asset_publisher/Sd1Q/rss"],"Navalmanzano": ["https://www.navalmanzano.es/home/-/asset_publisher/X3h6/rss"],"Navas de Riofrío": ["https://www.navasderiofrio.es/home/-/asset_publisher/Sd1Q/rss"],"Navas de San Antonio": ["https://www.navasdesanantonio.es/home/-/asset_publisher/qv0K/rss"],"Ortigosa del Monte": ["https://www.ortigosadelmonte.es/home/-/asset_publisher/Sd1Q/rss"],"Otero de Herreros": ["https://oterodeherreros.es/feed/"],"Palazuelos de Eresma": ["https://palazuelosdeeresma.es/feed/"],"Pinarnegrillo": ["https://www.pinarnegrillo.es/home/-/asset_publisher/Sd1Q/rss"],"Prádena": ["https://www.pradena.es/home/-/asset_publisher/yCd5/rss"],"Sacramenia": ["https://www.sacramenia.es/home/-/asset_publisher/Sd1Q/rss"],"San Cristóbal de Cuéllar": ["https://www.sancristobaldecuellar.es/home/-/asset_publisher/Sd1Q/rss"],"San Cristóbal de Segovia": ["https://www.sancristobaldesegovia.es/home/-/asset_publisher/Sd1Q/rss","https://www.sancristobaldesegovia.es/home/-/asset_publisher/44OBUNgUJAZC/rss","https://www.sancristobaldesegovia.es/home/-/asset_publisher/A9Rer5EVgk4q/rss"],"Sauquillo de Cabezas": ["https://www.sauquillodecabezas.es/home/-/asset_publisher/Sd1Q/rss"],"Trescasas": ["https://www.aytotrescasas.es/feed/"],"Turégano": ["https://www.turegano.es/home/-/asset_publisher/Sd1Q/rss"],"Valseca": ["https://www.valseca.es/home/-/asset_publisher/kP7j/rss"],"Zarzuela del Monte": ["https://www.zarzueladelmonte.es/home/-/asset_publisher/Sd1Q/rss"]};
// todas: lee todas las URLs (no solo la primera que funcione). pueblo: municipio por defecto si la noticia no lo dice.
// Lo publicado por un medio en los últimos 3 días, según Google Noticias (solo cuando su propio canal no responde)
const RESPALDO_GOOGLE = dominio => `https://news.google.com/rss/search?q=${encodeURIComponent(`site:${dominio} when:3d`)}&hl=es&gl=ES&ceid=ES:es`;
const FEEDS = [
  { nombre: "SegoviaUdaz", urls: ["https://segoviaudaz.es/feed/"], local: true },
  // Desde el 24-dic-2026 rechaza a los servidores de GitHub (403): si su canal falla, se lee por Google Noticias («respaldo»)
  { nombre: "esCuéllar", urls: ["https://escuellar.es/feed/"], respaldo: RESPALDO_GOOGLE("escuellar.es"), local: true },
  { nombre: "El Adelantado", urls: ["https://www.eladelantado.com/feed/", "https://www.eladelantado.com/rss/"], local: /\/(segovia|provincia|sucesos|local)\// },
  { nombre: "Tribuna de Segovia", urls: ["https://www.tribunasegovia.com/rss.xml"] },
  { nombre: "El Día de Segovia", urls: ["http://www.eldiasegovia.es/rss/DSGProvincia.xml", "http://www.eldiasegovia.es/RSS/DSGlocal.xml"], todas: true, local: true },
  { nombre: "El Día de Segovia", urls: ["http://www.eldiasegovia.es/RSS/DSGPortada.xml"] },
  { nombre: "El Norte de Castilla", urls: ["https://www.elnortedecastilla.es/rss/2.0/?section=segovia"], local: true },
  { nombre: "El Norte de Castilla", urls: ["https://www.elnortedecastilla.es/rss/2.0/portada"], soloSiMenciona: true },
  { nombre: "El Norte de Castilla", urls: ["https://www.elnortedecastilla.es/rss/2.0/?section=castillayleon"], soloSiMenciona: true },
  { nombre: "El Norte de Castilla", urls: ["https://www.elnortedecastilla.es/rss/2.0/?section=valladolid/provincia"], soloSiMenciona: true },
  { nombre: "Diario de Ávila", urls: ["https://www.diariodeavila.es/rss/DAProvincia.xml", "https://www.diariodeavila.es/RSS/DAlocal.xml"], todas: true, soloSiMenciona: true },
  { nombre: "Diputación de Segovia", urls: ["https://www.dipsegovia.es/noticias"] },
  { nombre: "Segovia Directo", urls: ["https://segoviadirecto.com/coverrss"], local: true },
  { nombre: "Segovia 24/7", urls: ["http://segovia247.es/coverrss"], local: true, soloSiMenciona: true }, // publica también internacional y de otras provincias
  { nombre: "El Nordeste de Segovia", urls: ["https://www.elnordestedesegovia.es/noticias?format=feed&type=rss", "https://www.elnordestedesegovia.es/?view=featured&id=1&format=feed&type=rss"] },
  { nombre: "El Espinar Información", urls: ["https://www.elespinar.org/feeds/posts/default?alt=rss"], pueblo: "El Espinar" },
  { nombre: "La Voz de El Espinar", urls: ["https://lavozdeelespinar.es/feed/"], pueblo: "El Espinar", local: true },
  { nombre: "La Granja-Valsaín", urls: ["https://www.lagranja-valsain.com/feed/"], pueblo: "Real Sitio de San Ildefonso" },
  { nombre: "Diario de Castilla y León", urls: ["https://www.diariodecastillayleon.es/rss/segovia.xml"], local: true },
  { nombre: "COPE Segovia", urls: ["https://www.cope.es/rss/emisoras/castilla-y-leon/segovia-provincia/segovia.xml", "https://www.cope.es/api/es/emisoras/castilla-y-leon/segovia-provincia/segovia/news/rss.xml"], soloSiMenciona: true },
  { nombre: "Onda Cero Segovia", urls: ["https://www.ondacero.es/rss/8521.xml"], local: true },
  { nombre: "Europa Press", urls: ["https://www.europapress.es/rss/rss.aspx?ch=283"], soloSiMenciona: true },
  { nombre: "Acueducto2", urls: ["https://www.acueducto2.com/feed/"], local: true },
  { nombre: "Segovia Sur", urls: ["https://www.segoviasur.com/feed/"], local: true },
  // Medios regionales y nacionales: solo lo que menciona Segovia o un pueblo
  { nombre: "okdiario", urls: ["https://okdiario.com/noticias/segovia/feed"], soloSiMenciona: true },
  { nombre: "Europa Press", urls: ["https://www.europapress.es/rss/rss.aspx?ch=304"], soloSiMenciona: true },
  { nombre: "ABC Castilla y León", urls: ["https://www.abc.es/rss/2.0/espana/castilla-leon/"], soloSiMenciona: true },
  { nombre: "20minutos", urls: ["https://www.20minutos.es/rss/castilla-y-leon/"], soloSiMenciona: true },
  { nombre: "eldiario.es Castilla y León", urls: ["https://www.eldiario.es/rss/castilla-y-leon/"], soloSiMenciona: true },
  { nombre: "El Español Castilla y León", urls: ["https://www.elespanol.com/rss/castilla-y-leon/"], soloSiMenciona: true },
  { nombre: "HoyCyL", urls: ["https://hoycyl.com/secciones/segovia/feed/", "https://hoycyl.com/feed/"], soloSiMenciona: true },
  // Partidos y sindicatos: solo cuentan movilizaciones, visitas, actos con fecha o noticias de un pueblo
  { nombre: "PP de Segovia", urls: ["https://ppsegovia.com/feed/"], tipo: "organizacion", local: true },
  { nombre: "PSOE de Segovia", urls: ["https://www.psoesegovia.es/feed/"], tipo: "organizacion", local: true },
  { nombre: "Salvemos la Saleta", urls: ["https://salvemoslasaleta.blogspot.com/feeds/posts/default?alt=rss"], pueblo: "Santa María la Real de Nieva" },
  // Colectivo de la capital que anuncia manifestaciones, concentraciones y huelgas (sus actos culturales no pasan el filtro)
  { nombre: "Foro Social de Segovia", urls: ["https://forosocialsg.blogspot.com/feeds/posts/default?alt=rss"], tipo: "organizacion" },
  { nombre: "PP de Castilla y León", urls: ["https://www.ppcyl.es/feed/"], tipo: "organizacion", soloSiMenciona: true },
  { nombre: "STECyL", urls: ["https://stecyl.net/feed/"], tipo: "organizacion", soloSiMenciona: true },
  { nombre: "UGT Castilla y León", urls: ["https://ugtcyl.es/web/feed"], tipo: "organizacion", soloSiMenciona: true },
  { nombre: "IU Segovia", urls: ["https://iusegovia.es/sg/feed/"], tipo: "organizacion", local: true },
  { nombre: "IU Castilla y León", urls: ["https://www.iucyl.es/feed"], tipo: "organizacion", soloSiMenciona: true },
  { nombre: "ASAJA Castilla y León", urls: ["https://www.asajacyl.com/feed"], tipo: "organizacion", soloSiMenciona: true },
  // Redes sociales oficiales con canal público (Bluesky): lo que publican aparece aunque la prensa no lo recoja
  { nombre: "PSOE de Segovia (Bluesky)", urls: ["https://bsky.app/profile/psoesegovia.bsky.social/rss"], tipo: "organizacion" },
  // Ayuntamientos con noticias propias (actos, plenos, fiestas, avisos)
  { nombre: "Ayuntamiento de Cuéllar", urls: ["https://www.aytocuellar.es/feed/"], pueblo: "Cuéllar" },
  { nombre: "Ayuntamiento de Cantalejo", urls: ["https://www.cantalejo.es/home/-/asset_publisher/QGA6lS8CBHs5/rss"], pueblo: "Cantalejo" },
  { nombre: "Ayuntamiento de Riaza", urls: ["https://www.riaza.es/home/-/asset_publisher/hr5A/rss"], pueblo: "Riaza" },
  { nombre: "Ayuntamiento de Sepúlveda", urls: ["https://www.sepulveda.es/home/-/asset_publisher/hr5A/rss"], pueblo: "Sepúlveda" },
  { nombre: "Ayuntamiento de La Lastrilla", urls: ["https://www.lalastrilla.es/home/-/asset_publisher/Sd1Q/rss"], pueblo: "La Lastrilla" },
  { nombre: "Agronews Castilla y León", urls: ["https://www.agronewscastillayleon.com/feed/"], soloSiMenciona: true },
  ...Object.entries(AYUNTAMIENTOS_WEB).map(([pueblo, urls]) => ({ nombre: "Ayuntamiento de " + pueblo, urls, pueblo, todas: urls.length > 1, ayto: true })),
];


// Clasificación y web de cada fuente (para la sección Medios de la app)
const INFO_FUENTE = {
  "El Adelantado": ["Periódicos y digitales de Segovia", "https://www.eladelantado.com"],
  "El Norte de Castilla": ["Periódicos y digitales de Segovia", "https://www.elnortedecastilla.es/segovia/"],
  "El Día de Segovia": ["Periódicos y digitales de Segovia", "https://www.eldiasegovia.es"],
  "Tribuna de Segovia": ["Periódicos y digitales de Segovia", "https://www.tribunasegovia.com"],
  "SegoviaUdaz": ["Periódicos y digitales de Segovia", "https://segoviaudaz.es"],
  "Segovia Directo": ["Periódicos y digitales de Segovia", "https://segoviadirecto.com"],
  "Segovia 24/7": ["Periódicos y digitales de Segovia", "https://segovia247.es"],
  "Acueducto2": ["Periódicos y digitales de Segovia", "https://www.acueducto2.com"],
  "esCuéllar": ["Comarcales y locales", "https://escuellar.es"],
  "La Voz de El Espinar": ["Comarcales y locales", "https://lavozdeelespinar.es"],
  "El Nordeste de Segovia": ["Comarcales y locales", "https://www.elnordestedesegovia.es"],
  "El Espinar Información": ["Comarcales y locales", "https://www.elespinar.org"],
  "La Granja-Valsaín": ["Comarcales y locales", "https://www.lagranja-valsain.com"],
  "COPE Segovia": ["Radio", "https://www.cope.es/emisoras/castilla-y-leon/segovia-provincia/segovia/noticias"],
  "Onda Cero Segovia": ["Radio", "https://www.ondacero.es/emisoras/castilla-y-leon/segovia/"],
  "Diario de Castilla y León": ["Agencias y medios regionales", "https://www.diariodecastillayleon.es/segovia/"],
  "Europa Press": ["Agencias y medios regionales", "https://www.europapress.es/castilla-y-leon/"],
  "Agronews Castilla y León": ["Sector agrario", "https://www.agronewscastillayleon.com"],
  "Diario de Ávila": ["Agencias y medios regionales", "https://www.diariodeavila.es"],
  "HoyCyL": ["Agencias y medios regionales", "https://hoycyl.com/secciones/segovia/"],
  "Diputación de Segovia": ["Instituciones", "https://www.dipsegovia.es/noticias"],
  "Segovia Sur": ["Comarcales y locales", "https://www.segoviasur.com"],
  "okdiario": ["Agencias y medios regionales", "https://okdiario.com/noticias/segovia"],
  "ABC Castilla y León": ["Agencias y medios regionales", "https://www.abc.es/espana/castilla-leon/"],
  "20minutos": ["Agencias y medios regionales", "https://www.20minutos.es/castilla-y-leon/"],
  "eldiario.es Castilla y León": ["Agencias y medios regionales", "https://www.eldiario.es/castilla-y-leon/"],
  "El Español Castilla y León": ["Agencias y medios regionales", "https://www.elespanol.com/castilla-y-leon/"],
  "PP de Segovia": ["Partidos y sindicatos", "https://ppsegovia.com"],
  "PSOE de Segovia": ["Partidos y sindicatos", "https://www.psoesegovia.es"],
  "Salvemos la Saleta": ["Plataformas vecinales", "https://salvemoslasaleta.blogspot.com"],
  "Foro Social de Segovia": ["Plataformas vecinales", "https://forosocialsg.blogspot.com"],
  "PP de Castilla y León": ["Partidos y sindicatos", "https://www.ppcyl.es"],
  "STECyL": ["Partidos y sindicatos", "https://stecyl.net"],
  "IU Segovia": ["Partidos y sindicatos", "https://iusegovia.es/sg/"],
  "IU Castilla y León": ["Partidos y sindicatos", "https://www.iucyl.es"],
  "ASAJA Castilla y León": ["Sector agrario", "https://www.asajacyl.com"],
  "PSOE de Segovia (Bluesky)": ["Redes sociales oficiales", "https://bsky.app/profile/psoesegovia.bsky.social"],
  "UGT Castilla y León": ["Partidos y sindicatos", "https://ugtcyl.es/web/"],
};
const infoFuente = f => f.nombre.startsWith("Ayuntamiento de ") ? ["Ayuntamientos", (f.urls[0].match(/^https?:\/\/[^/]+/) || [""])[0]] : (INFO_FUENTE[f.nombre] || ["Otros", ""]);

// Búsquedas en Google Noticias (cubren también radios, agencias y medios sin RSS propio)
const BUSQUEDAS = [
  // Temas (toda la provincia)
  '"Guardia Civil" Segovia',
  'Segovia detenido OR detenidos OR investigado OR investigados',
  'Segovia robo OR estafa OR agresión OR reyerta OR okupas',
  'Segovia accidente OR atropello OR incendio OR rescate OR fallecido',
  'Segovia concentración OR manifestación OR protesta OR movilización',
  'Segovia huelga OR paros OR sindicatos OR CCOO OR UGT',
  'Segovia "plataforma" vecinos OR vecinal OR "recogida de firmas"',
  'Segovia tractorada OR agricultores OR ganaderos protesta',
  'Segovia macrogranja OR biogás OR biometano OR fotovoltaica OR "planta solar" OR eólico',
  '"Stop Biogás" OR "planta de biometano" OR "planta de biogás" Segovia',
  'Segovia embalse OR pantano OR presa OR vertido OR contaminación OR sequía',
  'Segovia cantera OR vertedero OR "impacto ambiental" OR tala OR lobo OR "incendio forestal"',
  'Segovia pleno OR alcalde OR moción OR concejales',
  'Segovia fiestas OR encierros OR "concentración motera" OR festival',
  'Segovia visita ministro OR ministra OR presidente OR consejero OR delegado',
  'Segovia mitin OR campaña OR candidatos',
  // Visitas de dirigentes
  'Segovia Feijóo OR Sánchez OR Abascal OR Mañueco OR Buxadé OR Tellado OR Montserrat OR Bolaños visita OR campaña',
  'Labajos Onésimo OR "Onésimo Redondo" OR Falange OR homenaje',
  'Segovia Falange OR franquista OR "memoria histórica" OR fosa OR exhumación',
  'Segovia pintadas OR vandalismo OR ultras OR "extrema derecha" OR "extrema izquierda" OR antifascista OR neonazi',
  'Segovia banda OR bandas OR pandilla OR "delito de odio" OR racismo',
  'Segovia polémica OR tensión OR crispación OR abucheos OR "malestar vecinal"',
  'Segovia inmigrantes OR migrantes OR "centro de acogida" OR desalojo OR okupación',
  'Segovia "Subdelegación del Gobierno" OR subdelegado OR "Diputación de Segovia"',
  'Segovia yihadista OR radicalizado OR terrorismo OR "apología del terrorismo"',
  'Segovia sabotaje OR "robo de cobre" OR cable OR catenaria OR "tendido eléctrico"',
  'Segovia ERE OR despidos OR "cierre de la fábrica" OR "comité de empresa" OR plantilla',
  'Segovia antitaurinos OR animalistas OR PACMA OR "maltrato animal" OR encierros protesta',
  'Segovia carteles electorales OR mitin incidentes OR boicot OR abucheos campaña',
  'Segovia desinformación OR bulo OR injerencia OR rusa OR espionaje OR ciberataque',
  'Segovia dron OR drones prisión OR "centro penitenciario" OR sobrevuelo',
  // Fuentes sin canal propio que funcione: Cadena SER Segovia, el 112 y los avisos naranja y rojo de AEMET
  'site:cadenaser.com Segovia',
  'Segovia "112" OR "Emergencias 112" OR bomberos',
  'Segovia AEMET "aviso naranja" OR "aviso rojo" OR "alerta naranja" OR "alerta roja"',
  // Pueblos grandes y cabeceras de comarca
  '(Cuéllar OR "Navas de Oro" OR Samboal OR Chañe OR Fuentepelayo) Segovia',
  '("El Espinar" OR "San Rafael" OR "Navas de San Antonio" OR "Otero de Herreros") Segovia',
  '("La Granja" OR "San Ildefonso" OR Valsaín OR Torrecaballeros OR Trescasas) Segovia',
  '("Palazuelos de Eresma" OR "La Lastrilla" OR "San Cristóbal de Segovia" OR Hontanares) Segovia',
  '(Cantalejo OR Turégano OR Cantimpalos OR Carbonero OR Escalona) Segovia',
  '(Riaza OR Ayllón OR Sepúlveda OR Boceguillas OR Prádena OR Navafría) Segovia',
  '("Nava de la Asunción" OR Coca OR "Santa María la Real de Nieva" OR Bernardos OR Navalmanzano) Segovia',
  '(Villacastín OR "Valverde del Majano" OR Abades OR Martín Muñoz OR Lastras) Segovia',
  '(Fuentidueña OR Sacramenia OR Aguilafuente OR Mozoncillo OR Zarzuela) Segovia',
];
// Solo se aceptan resultados de Google Noticias de estos medios (o de cualquiera con "Segovia" o "Castilla" en el nombre)
const MEDIOS_OK_RE = /segovia|castilla|aemet|cuellar|nordeste|adelantado|norte de castilla|ical|europa press|cope|cadena ser|onda cero|rtvcyl|la 8|cyltv|el espanol|el mundo|abc|la razon|20 ?minutos|rtve|eldiario|el pais|efe|infolibre|la sexta|antena 3|telecinco|cuatro|el confidencial|okdiario|libertad digital|vozpopuli|nius|la vanguardia|el periodico|publico|huffpost|niusdiario|noticiascyl|tribuna|guardia civil|interior|ministerio|junta|diputacion|ayuntamiento|subdelegacion|112/;
// Medios locales de otras provincias (Onda Cero Jaén, Tribuna de León, Ayuntamiento de ... Fuerteventura): fuera.
// Ávila, Valladolid, Madrid y Soria se dejan pasar porque a veces cuentan cosas de pueblos de Segovia limítrofes.
const OTRA_PROVINCIA = /alava|albacete|alicante|almeria|asturias|badajoz|baleares|barcelona|burgos|caceres|cadiz|cantabria|castellon|ciudad real|cordoba|coruna|cuenca|girona|granada|guadalajara|gipuzkoa|guipuzcoa|huelva|huesca|jaen|\bleon\b|lleida|rioja|lugo|malaga|murcia|navarra|ourense|palencia|las palmas|pontevedra|salamanca|tenerife|sevilla|tarragona|teruel|toledo|valencia|vizcaya|bizkaia|bilbao|zamora|zaragoza|fuerteventura|lanzarote|canarias|galicia|andalucia|cataluna|aragon|extremadura|ceuta|melilla|mallorca|ibiza|menorca|gijon|oviedo|vigo|elche|cartagena|jerez|marbella|puerto del rosario/;
const MEDIOS_OK = { test: m => MEDIOS_OK_RE.test(m) && !NO_ESPANA.test(m) && !(/ayuntamiento|\bayto\b/.test(m) && !MENCIONA_SEGOVIA.test(m)) && !(OTRA_PROVINCIA.test(m) && !/segovia|castilla y leon|castilla-leon/.test(m)) };
const GRUPOS_PUEBLOS = (() => {
  const nombres = MUNICIPIOS.map(m => m.includes(" ") || AMBIGUOS.has(m) ? `"${m}"` : m);
  const g = []; for (let i = 0; i < nombres.length; i += 12) g.push(`(${nombres.slice(i, i + 12).join(" OR ")}) Segovia`);
  return g;
})();
const gnews = q => `https://news.google.com/rss/search?q=${encodeURIComponent(q + " when:3d")}&hl=es&gl=ES&ceid=ES:es`;

/* ------------------------------------------------------------------ */
/* Utilidades                                                          */
/* ------------------------------------------------------------------ */
const norm = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Letras con tilde y signos que algunas webs envían codificados (&oacute; &ntilde; &laquo;...)
const ENT = { aacute:"á", eacute:"é", iacute:"í", oacute:"ó", uacute:"ú", Aacute:"Á", Eacute:"É", Iacute:"Í", Oacute:"Ó", Uacute:"Ú", ntilde:"ñ", Ntilde:"Ñ", uuml:"ü", Uuml:"Ü", iquest:"¿", iexcl:"¡", laquo:"«", raquo:"»",
  ldquo:"“", rdquo:"”", lsquo:"‘", rsquo:"’", hellip:"…", mdash:"—", ndash:"–", euro:"€", ordf:"ª", ordm:"º", deg:"º", middot:"·", ccedil:"ç", agrave:"à", egrave:"è", ograve:"ò", nbsp:" ", quot:'"', apos:"'" };
const desEnt = s => String(s ?? "").replace(/&amp;(?=[a-zA-Z]+;|#)/g, "&").replace(/&([a-zA-Z]+);/g, (m, k) => ENT[k] ?? m)
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return " "; } }).replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch { return " "; } }).replace(/&amp;/g, "&");
const limpia = html => String(html ?? "")
  .replace(/<!\[CDATA\[|\]\]>/g, "")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;(?=#?\w+;)/g, "&")
  .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
  .replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => { try { return String.fromCodePoint(parseInt(n, 16)); } catch { return " "; } }).replace(/&#(\d+);/g, (_, n) => { try { return String.fromCodePoint(+n); } catch { return " "; } }).replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&([a-zA-Z]+);/g, (m, k) => ENT[k] ?? m)
  .replace(/\s+/g, " ").trim();
const sinColas = s => String(s || "").replace(/\bVersion:\s*\d[\d.]*\s+StartHTML?:?\S*\s+EndHTML?:?\S*\s*/gi, "").replace(/\bVersion:\S*\s+Start\S*\s+End\S*\s*/gi, "").split(/\s(?:M[aá]s informaci[oó]n|Leer m[aá]s|Sigue leyendo|La entrada .{0,200}? se public[oó] primero en)\b/i)[0].trim();
const recorta = (s, n = 260) => s.length <= n ? s : s.slice(0, s.lastIndexOf(" ", n)) + "…";
const hash = s => createHash("sha1").update(s).digest("hex").slice(0, 12);
const fechaMadrid = d => new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
const horaMadrid = d => new Intl.DateTimeFormat("es-ES", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(d);
const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@", textNodeName: "#text", cdataPropName: false, processEntities: false, htmlEntities: false });

async function descarga(url) {
  const r = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", "Accept": "application/rss+xml, application/xml, text/xml, */*", "Accept-Language": "es-ES,es;q=0.9" },
    signal: AbortSignal.timeout(20000), redirect: "follow",
  });
  let res = r;
  // Algunos servidores rechazan las cabeceras de lector de RSS: se reintenta como un navegador normal
  if (!res.ok && ![404, 410].includes(res.status)) { await new Promise(r => setTimeout(r, 1500)); res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36" }, signal: AbortSignal.timeout(20000), redirect: "follow" }); }
  if (!res.ok) throw new Error("HTTP " + res.status);
  const txt = await res.text();
  if (!/<(rss|feed|rdf:RDF|urlset)[\s>]/i.test(txt.slice(0, 3000)) && !/asset_publisher\/[^/"']+\/content\//.test(txt)) throw new Error("no es un feed");
  return txt;
}

// Foto de la noticia en el RSS: media:content, media:thumbnail, enclosure o la primera <img> del texto
function imagenDe(it) {
  const at = v => (Array.isArray(v) ? v[0] : v)?.["@url"];
  let u = at(it["media:content"]) || at(it["media:thumbnail"]) || (/image/.test((Array.isArray(it.enclosure) ? it.enclosure[0] : it.enclosure)?.["@type"] || "") ? at(it.enclosure) : "");
  if (!u) {
    const raw = [it["content:encoded"], it.description, it.content, it.summary].map(v => typeof v === "object" && v ? (v["#text"] ?? "") : (v ?? "")).join(" ")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    u = (raw.match(/<img[^>]+src=["']([^"']+)["']/i) || [])[1];
  }
  return limpiaImg(u);
}
function limpiaImg(u) {
  if (!u || typeof u !== "string") return "";
  u = u.trim().replace(/&amp;/g, "&").replace(/^\/\//, "https://").replace(/^http:\/\//, "https://");
  if (!/^https:\/\//.test(u) || /\.(svg|gif)(\?|$)|pixel|logo|avatar|gravatar|emoji|placeholder|1x1/i.test(u)) return "";
  return u;
}

function items(xml) {
  // Páginas de noticias sin RSS (portales Liferay como el de la Diputación): titulares enlazados del listado
  if (!/^\s*(<\?xml|<rss|<feed|<rdf)/i.test(String(xml).slice(0, 300)) && /asset_publisher\/[^/"']+\/content\//.test(xml)) {
    // Cada noticia puede tener varios enlaces (foto, "fecha + área", titular): se queda el titular y se aprovecha la fecha
    const MESES = { enero: 0, febrero: 1, marzo: 2, abril: 3, mayo: 4, junio: 5, julio: 6, agosto: 7, septiembre: 8, octubre: 9, noviembre: 10, diciembre: 11 };
    const porUrl = new Map();
    for (const m of String(xml).matchAll(/<a[^>]+href=["'](https:\/\/[^"'?#]+\/-\/asset_publisher\/[^/"']+\/content\/[^"'?#]+)[^"']*["'][^>]*>([\s\S]{1,600}?)<\/a>/gi)) {
      const txt = limpia(m[2]); const o = porUrl.get(m[1]) || { url: m[1], titulo: "", fecha: null };
      const f = norm(txt).match(/^(\d{1,2}) (enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre) (\d{4})/);
      if (f) o.fecha = new Date(Date.UTC(+f[3], MESES[f[2]], +f[1], 10));
      else if (txt.length > o.titulo.length) o.titulo = txt;
      porUrl.set(m[1], o);
    }
    return [...porUrl.values()].filter(x => x.titulo.length > 25)
      .map(x => ({ titulo: x.titulo, url: x.url, fecha: x.fecha || new Date(), sinFecha: !x.fecha, texto: "", cuerpo: "", fuente: "" }));
  }
  const d = parser.parse(xml);
  // Sitemap de noticias de Google (El Día de Segovia no tiene RSS)
  if (d?.urlset) {
    const urls = d.urlset.url; const txt = v => typeof v === "object" && v !== null ? (v["#text"] ?? "") : (v ?? "");
    return (Array.isArray(urls) ? urls : [urls]).map(u => ({
      titulo: limpia(txt(u?.["news:news"]?.["news:title"])), url: String(txt(u?.loc)).trim(),
      fecha: new Date(txt(u?.["news:news"]?.["news:publication_date"]) || txt(u?.lastmod) || Date.now()), texto: "", fuente: "",
    })).filter(x => x.titulo && /^https?:\/\//.test(x.url));
  }
  const lista = d?.rss?.channel?.item ?? d?.rss?.item ?? d?.feed?.entry ?? d?.["rdf:RDF"]?.item ?? [];
  return (Array.isArray(lista) ? lista : [lista]).map(it => {
    const txt = v => typeof v === "object" && v !== null ? (v["#text"] ?? "") : (v ?? "");
    let link = it.link;
    if (Array.isArray(link)) link = (link.find(l => l?.["@rel"] === "alternate") ?? link[0]);
    link = typeof link === "object" ? (link?.["@href"] ?? link?.["#text"]) : link;
    return {
      img: imagenDe(it),
      // Publicaciones de redes sociales (Bluesky) no traen título: se usa el principio del texto
      titulo: limpia(txt(it.title)) || (t => t.length > 150 ? t.slice(0, 150).replace(/\s+\S*$/, "") + "…" : t)(limpia(txt(it.description)).split(/(?<=[.!?])\s/)[0] || ""),
      url: String(link ?? "").trim(),
      fecha: new Date(txt(it.pubDate) || txt(it.published) || txt(it.updated) || txt(it["dc:date"]) || Date.now()), sinFecha: !(txt(it.pubDate) || txt(it.published) || txt(it.updated) || txt(it["dc:date"])),
      sinFecha: !(txt(it.pubDate) || txt(it.published) || txt(it.updated) || txt(it["dc:date"])),
      texto: limpia(txt(it.description) || txt(it.summary) || txt(it["content:encoded"]) || txt(it.content)),
      cuerpo: limpia(txt(it["content:encoded"]) || txt(it.content) || ""),
      fuente: limpia(txt(it.source)),
    };
  }).filter(x => x.titulo && /^https?:\/\//.test(x.url)).map(x => {
    // Google Noticias: el titular acaba en « - Medio» y el texto solo lo repite
    if (!/^https?:\/\/news\.google\./.test(x.url) || !x.fuente) return x;
    const titulo = x.titulo.endsWith(" - " + x.fuente) ? x.titulo.slice(0, -(x.fuente.length + 3)) : x.titulo;
    return { ...x, titulo, texto: norm(x.texto).startsWith(norm(titulo)) ? "" : x.texto, cuerpo: "" };
  });
}

/* ------------------------------------------------------------------ */
/* Clasificación                                                       */
/* ------------------------------------------------------------------ */
const MUNIS = [
  ...MUNICIPIOS.map(m => [m, m]),
  ...Object.entries(ALIAS).map(([a, m]) => [a, m]),
  ...BARRIOS_CAPITAL.map(b => [b, "Segovia"]),
].sort((a, b) => b[0].length - a[0].length);
const MUNI_RE = MUNIS.map(([nombre, municipio]) => {
  const n = reEsc(nombre);
  const pre = AMBIGUOS.has(nombre) ? "(?:\\b(?:en|de|a|desde|hacia|vecinos de|localidad de|municipio de|pueblo de)\\s)" : "(?:^|[^\\p{L}])";
  // Pueblos que también son apellidos: valen además al principio del titular seguidos de un verbo, o con "(Segovia)"
  const inicio = AMBIGUOS.has(nombre) ? new RegExp("^\\s(" + n + ")(?=\\s+[a-záéíóúñ]|\\s*\\(segovia\\))", "u") : null;
  return { municipio, re: new RegExp(pre + "(" + n + ")(?![\\p{L}])", "u"), inicio };
});

const PERMITIDOS_ANTES = new Set(["Ayuntamiento","Villa","Comunidad","Tierra","Real","Sitio","Plaza","Colegio","Instituto","Club","Diputación","Alcalde","Alcaldesa","Centro","Hoces","Castillo","Feria","Fiestas","Polígono","Calle","Carretera","Puerto","Estación","Mancomunidad","Partido","Juzgado","Cuartel","Puesto","Municipio","Pueblo","Localidad","Noticias","Vecinos","Segovia","Provincia","Hoy","Ayer"]);
function municipioDe(texto) {
  let t = " " + texto + " ";
  const hallados = [], viales = [];
  for (const { municipio, re, inicio } of MUNI_RE) {
    const m = t.match(re) || (inicio && t.match(inicio)) || (inicio && t.replace(/\(Segovia\)/g, "(segovia)").match(inicio));
    if (m) {
      const antes = t.slice(Math.max(0, m.index + m[0].indexOf(m[1]) - 30), m.index + m[0].indexOf(m[1]));
      const prev = antes.match(/([A-ZÁÉÍÓÚÑ][a-záéíóúñ]+)[\s-]+$/u);
      const esApellido = prev && !PERMITIDOS_ANTES.has(prev[1]);
      // «Carretera de Villacastín» (o «de Cuéllar a Navalmanzano») es una vía, a menudo una calle de la capital: no dice que pase en ese pueblo
      const esVia = /\b(carretera|ctra\.?)\s+(del?\s+)?((\S+\s+){0,3}(a|hasta|hacia)\s+)?$/iu.test(antes);
      if (municipio && !esApellido && !esVia) hallados.push(municipio);
      if (municipio && esVia) viales.push(municipio);
      t = t.replace(m[1], " ".repeat(m[1].length)); // evita que "Nieva" vuelva a contar dentro de "Santa María la Real de Nieva"
    }
  }
  const unicos = [...new Set(hallados)];
  const pueblos = unicos.filter(m => m !== "Segovia");
  if (pueblos.length === 1) return pueblos[0];
  if (pueblos.length > 1) return "Provincia";
  if (/\b(un|una|el|la|varios|algunos) (pueblos?|localidad(es)?|municipios?) (de (la provincia de )?segovia|segovian[oa]s?)|provincia de segovia/.test(norm(texto))) return "Provincia";
  if (unicos.includes("Segovia")) return "Segovia";
  if (viales.length) return "Provincia"; // solo sale una carretera: en la provincia, sin pueblo concreto
  const n = norm(texto);
  if (/\bprovincia\b(?! de (avila|valladolid|soria|burgos|madrid|toledo|leon|salamanca|zamora|palencia|guadalajara|badajoz|caceres|cuenca|teruel|huesca|zaragoza|la rioja|cantabria|asturias|lugo|ourense|pontevedra|a coruna|sevilla|cordoba|jaen|granada|malaga|cadiz|huelva|almeria|murcia|alicante|valencia|castellon|albacete|ciudad real|barcelona|girona|lleida|tarragona|navarra|alava|bizkaia|gipuzkoa|baleares|las palmas|tenerife)\b)|diputacion(?! permanente| (provincial )?de (avila|valladolid|soria|burgos|madrid|toledo|leon|salamanca|zamora|palencia|guadalajara|badajoz|caceres|cuenca|teruel|huesca|zaragoza|la rioja|cantabria|asturias|lugo|ourense|pontevedra|a coruna|sevilla|cordoba|jaen|granada|malaga|cadiz|huelva|almeria|murcia|alicante|valencia|castellon|albacete|ciudad real|barcelona|girona|lleida|tarragona|navarra|alava|bizkaia|gipuzkoa|baleares|las palmas|tenerife)\b)|pueblos de segovia|toda segovia|comarca|nordeste|tierra de pinares|campina segoviana|sierra de ayllon|alcaldes de la zona/.test(n)) return "Provincia";
  return /segovia/.test(n) ? "Segovia" : "General";
}

const PATRONES = {
  policial: /arma blanca|\bnavajazos?|\bpunaladas?|ley mordaza|ley de seguridad ciudadana|actos? vandalic\w*|vandalismo|vandalos|suplant\w*|usurpa\w* (de )?(la )?identidad|(arranca\w*|destroz\w*|vandaliz\w*|queman?|rajan?|pintadas? (en|contra)).{0,40}(carteles|sede|caseta|carpa|furgoneta) (electoral|del (pp|psoe|vox|sumar|podemos|iu))|ataque a la sede|escrache|boicot\w* (a|al|el) (mitin|acto)|reventar (el|un) (mitin|acto)|incidentes? en (el|un) (mitin|acto electoral)|agresion a (un|una) (candidat|interventor|apoderad|militante)|amenazas? a (un|una|la|el) candidat|\bdetien\w*|\bdetuv\w*|estupefacient\w*|ciberestafa|ciberdelito|ciberataque|antinarco|antidroga|narcotrafic\w*|narcos?\b|soborn\w*|cohecho|se vendio a|corrupcion policial|\bphishing|\bransomware|secuestro de datos|suplantacion de identidad|estafas? (online|telefonica|informatica|por internet|bancaria)|\bhackers?\b|\bhackea|ataque informatico|\bincibe\b|amenazas? de bomba|fabricar (una )?bomba|artefacto explosivo|\bexplosivos\b|bomba (casera|lapa)|ciberataques?|ciberdelinc|\bhackeo|mensajes intimidatorios|yihadis|islamista radical|radicalizad|radicalizacion|terroris|celula (yihadista|terrorista|islamista)|daesh|estado islamico|apologia del terrorismo|enaltecimiento del terrorismo|sabotaje|saboteado|robo de cobre|robos? de cable|cable de cobre|roban (el )?cobre|tendido electrico|torre (electrica|de alta tension)|antena de telefonia|repetidor de (telefonia|television|senal)|catenaria|incendio intencionado en (la )?(subestacion|antena|repetidor)|(robo|asalt\w*|sabote\w*|incendio|ataque) (en|a|contra) (la |una )?subestacion|\bdrones? (sobre|en|vuela|sobrevol|cerca de)? ?(la )?(prision|carcel|centro penitenciario|academia de artilleria|base|palacio)|sobrevuel\w* (con )?(un )?dron|\bdron(es)? (prohibido|interceptado|derribado|ilegal)|vuelo de drones|seguridad ciudadana|seguridad en las calles|inseguridad|guardia civil|policia|\bpresos?\b|reclus|funcionario de prisiones|lesiona a|detenid|detencion|arrest|\binvestigad[oa]s?\b|robo|\brobar|roband|robaron|retienen|retenido|pillad[oa] (robando|in fraganti)|sorprendid[oa] (robando|cuando)|ladron|hurto|estafa|\btimos?\b|droga|marihuana|cocaina|juzgado|tribunal|audiencia provincial|(?<!abandono |olvido |desidia )condena(?! a (la|las|los|el|estas?|estos?|su|sus) (iglesias?|edificios?|patrimonio|pueblo|desaparicion|ruina|olvido))|juicio|prision|carcel|penitenciari|agresion|agredid|violencia de genero|maltrato|delito|\boperacion|okupa|atraco|sustraccion|incautad|furtiv|apunal|reyerta|pelea|altercado|seprona|antidroga|narcotrafico|bandas? (latina|juvenil|organizada|criminal|de (ladrones|delincuentes|atracadores|narcotraficantes))|trinitarios|dominican don|pandilla|clan familiar|grupo organizado|organizacion criminal|delito de odio|delitos de odio|racis|xenofob|homofob|intercept\w* a (un|una|dos|tres|cuatro|varios)|carterist|\bamenaz(o|aron|aba|aban)\b|\bamenazas\b|\bamenazan? (a|al) (su|sus|una?|los|las|el|la|vecin|agente|guardia|policia|medico|profesor)|amenaza de muerte|amenazad[oa]s? (de muerte|con|por)|extorsion|ocupacion (ilegal|de (una |la |un )?(vivienda|casa|piso|nave|inmueble))|okupad/,
  social: /nacid[oa]s en otros paises|poblacion (extranjera|inmigrante)|vecinos (extranjeros|foraneos)|\binmigra(cion|ntes?)\b|\bere\b|\berte\b|minutos? de silencio|listas? de espera|espera quirurgica|expediente de regulacion|despidos?|cierre de (la )?(fabrica|planta|empresa|factoria|mina|centro)|cierra (la )?(fabrica|planta|factoria)|deslocaliza|plantilla (en|se) (huelga|moviliza|concentra)|comite de empresa|conflicto laboral|impagos? (a|de) (los )?trabajadores|sin cobrar|antitaurin|animalista|pacma|maltrato animal|contra (los )?(encierros|toros|festejos taurinos|la caza)|protesta (contra )?(los )?(toros|encierros)|cazadores? (protest|se manifiest)|santuario animal|carteles? (electorales? )?(arrancad|quemad|destrozad|vandaliz|pintad|rot)|pegada de carteles|incidentes? (en|durante) (el|un) mitin|increpa|abuchea|acto electoral (interrumpid|suspendid)|boicot|concentracion|manifestacion|protesta|huelga|paros|\bparar\b|llamad[oa]s a (la huelga|parar|movilizarse|concentrarse)|plataforma|movilizacion|se moviliza|movilizan|movilizarse|movilizara|reivindica\w*(?! (la|el|su|sus|los|las) (calidad|valor|figura|legado|historia|patrimonio|unidad|papel|importancia|personalidad|memoria|identidad|tradicion))|pancarta|sindicat|ccoo|\bugt\b|\bcgt\b|\bcsif\b|\bstecyl\b|asociacion vecinal|vecinos (denuncian|protestan|reclaman|se oponen|se movilizan|exigen)|recogida de firmas|recoge(n)? firmas|firmas contra|marea blanca|se oponen|cacerolada|encierro|tractorada|asaja|\bupa\b|\bcoag\b|union de campesinos|ecologistas|alegaciones|\bere\b|\berte\b|despidos|cierre de la (empresa|fabrica|planta)|comite de empresa|\bultras\b|ultraderech|ultraizquierd|grupo ultra|extrema (derecha|izquierda)|antifa|fascis|pintadas|vandal|disturbios|radical|yihad|terroris|centro de acogida|refugiados|inmigra|migrante|temporeros|menores no acompanados|\bmenas?\b|patera|en situacion irregular|regularizacion|neonazi|nazi|esvastica|franquis|falange|anarquis|antisistema|abertzale|polemica|crispacion|tension|enfrentamiento|abuche|insultos|boicot|escrache|indignacion|indigna a|indignados|malestar|(vecinos|padres|familias|trabajadores|plantilla|agricultores|ganaderos|usuarios|hosteleros|comerciantes|sanitarios|medicos|enfermer\w+|profesores|docentes|alumnos|estudiantes|afectados|jubilados|pensionistas|taxistas|transportistas)( de [\w ]{2,30})? (critican|denuncian|protestan|reclaman|exigen|se quejan|muestran su malestar|se oponen|rechazan|se movilizan|alertan|estallan|se plantan)|okupa|ocupacion ilegal|desalojo|desahucio/,
  // Temas que solo interesan si hay conflicto (rechazo vecinal, alegaciones, moratorias...)
  proyecto: /macrogranja|granja porcina|biogas|biometano|fotovoltaic|planta solar|parque solar|placas solares|eolic|aerogenerador|mineria|cantera|vertedero|depuradora|linea de alta tension|agricultores|ganaderos|convenio|colectivo/,
  medioambiente: /privatiz\w* (de )?(la )?(gestion )?(del )?(servicio )?(de(l)? )?agua|gestion (integral )?del (ciclo del agua|servicio (municipal )?de(l)? agua|agua)|adjudica\w*.{0,60}\b(agua|abastecimiento|depuracion)\b|biomasa|red de calor|central termica|calefaccion de distrito|energia renovable|renovables|hidrogeno verde|bateria de almacenamiento|embalse|pantano|\bpresas? (de|del)\b|\bazud|rio (eresma|cega|duraton|riaza|voltoya|moros|piron|adaja|zapardiel|pirón)|caudal|\bvertidos?\b|contamina|purines|nitratos|acuifero|sequia|restricciones de agua|\bchd\b|confederacion hidrografica|tratamiento del agua|agua no apta|no apta para (el )?consumo|cortes? de(l)? (suministro de )?agua|agua potable|abastecimiento de agua|depuradora|\bedar\b|macrogranja|granja (porcina|de cerdos|avicola|intensiva)|explotacion porcina|biogas|biometano|planta (solar|fotovoltaica|de biogas|de biometano|de residuos|de reciclaje|de hidrogeno)|parque (solar|eolico|fotovoltaico)|fotovoltaic|huerto solar|aerogenerador|eolico|linea de (muy )?alta tension|subestacion|cantera|mineria|\bmina\b|extraccion de|gravera|vertedero|residuos|incendios? forestal|quema de rastrojos|\btala\b|talas|deforestac|plantacion (de|forestal)|repoblacion|monte publico|\bpinos\b|resina|\blobos?\b|ataques? de lobo|especies? invasora|plaga|espacio natural|red natura|\bzepa\b|parque (nacional|natural)|hoces del (duraton|riaza)|impacto ambiental|evaluacion ambiental|declaracion de impacto|medio ?ambient|ecologist|cambio climatico|calidad del agua|fauna|biodiversidad/,
  autoridades: /nuevo subdelegado|nueva subdelegada|toma (de )?posesion|alcalde(sa)? de madrid|martinez-almeida|\balmeida\b|(?<!navares de )\bayuso\b(?! (de|del) )|acto del (pp|psoe|vox|sumar|podemos|iu|frente amplio)|encuentro con (el|la) (pp|psoe|vox|militancia|afiliados)|visita (del|de la|de los|de) (ministr|president|rey|reina|delegad|subdelegad|consejer|vicepresident|secretari|director general|procurador|senador|diputad|candidat|lider|alcalde)|visitara|ministr[oa] .{0,40}(segovia|visita)|felipe vi|\bel rey\b|la reina|princesa leonor|manueco|presidente de la junta|delegado del gobierno|delegad[oa] de la junta|subdelegad[oa] del gobierno|mitin|campana electoral|acto electoral|acto de campana|cierre de campana|abascal|feijoo|pedro sanchez|yolanda diaz|ione belarra|irene montero|garcia-gallardo|pollan|carriedo|suarez-quinones|oscar puente|ministerio del interior|director general de la guardia civil|secretari[oa] de estado|comitiva|autoridades/,
  politica: /\bmitin\w*|ayusomania|segun el cis\b|\bel cis\b|sondeo electoral|encuesta electoral|intencion de voto|cabeza de lista|\b(vox|psoe|pp|sumar|podemos(?! \w+(ar|er|ir)\b)|iu|upl|ciudadanos)\b[^.]{0,40}\b(asegura|denuncia|critica|acusa|carga|exige|reclama|propone|promete|advierte|pide|defiende|apuesta|presenta|llama|insta|lamenta|afirma|garantiza|se compromete)|\((vox|pp|psoe|sumar|podemos|iu|upl|se|frente amplio|xav|espana vaciada)\)|pegada de carteles|cierre de campana|jornada de reflexion|debate electoral|papeletas|interventor\w*|apoderad[oa]s|caravana electoral|acto electoral|actos? de campana|\b(buxade|abascal|feijoo|sanchez|manueco|almeida|montserrat|tellado|gamarra)\b|\b(rus[oa]s?|prorrus\w*|kremlin)\b.{0,60}(manipul|propaganda|desinform|injerencia|espia)|(manipul|propaganda|desinform|injerencia).{0,60}\b(rus[oa]s?|kremlin)\b|desinformacion|\bbulos?\b|injerencia|propaganda rusa|prorrus|espionaje|\bespias?\b|agentes? extranjer|campana de manipulacion|ciberataque|hackeo|\bhackers?\b|pleno|alcalde|alcaldesa|concejal|oposicion|cortes de castilla|consejer|subdelegad|delegado del gobierno|procurador|senador|diputad[oa]s? (provincial|nacional)|\bministr|\bpp\b|psoe|\bvox\b|podemos|izquierda unida|segovia en marcha|frente amplio|espana vaciada|por avila|elecciones|candidat|cabeza de lista|\b(?!25n\b)\d{1,2}n\b|electoral|votantes|\bvoto\b|\bmocion|dimision|dimite|cese|denuncia (el|la) (pp|psoe|vox|grupo)|partido popular|partido socialista|gobierno municipal|equipo de gobierno/,
  emergencias: /desaloj\w* (un |el )?tren|evacu\w* (a )?(los )?pasajeros|tren (averiado|parado|detenido)|colapso de (la )?presa|rotura de (la )?presa|desembalse de emergencia|intoxicad|intoxicacion|monoxido|inhalacion de humo|accidente|colision|choque|salida de via|atropell|herid|fallec|muere|murio|incendio|(?<!jugando con |fuegos artificiales|con )fuego(?!s artificiales)|bomberos|rescat|112|desaparecid|inundacion|nevada|(?<!contratacion |contrato |empleo |incapacidad |trabajo |personal |puesto |plaza |baja )temporal(?! de (empleo|trabajo|personal))|aviso (amarillo|naranja|rojo)|corte de (la )?carretera|(?<!abiert[oa]s? al |nuevo vial .{0,60})trafico|\bdgt\b|\ba-1\b|\ba-6\b|\bap-6\b|\bap-61\b|n-110|n-603|cl-6\d\d|sg-\d|evacuad|derrumbe|explosion/,
  economia: /empresa|empleo|paro registrado|inversion|millones de euros|industria|agricultor|ganader|poligono|comercio|negocio|turismo|hosteleria|subvencion|ayudas|precio/,
  sociedad: /sanidad|centro de salud|consultorio|hospital|colegio|instituto|educacion|vivienda|mayores|residencia|despoblacion|servicios sociales|universidad|medico/,
  cultura: /fiesta|fiestas|concierto|festival|teatro|exposicion|feria|romeria|procesion|halloween|certamen|museo|\bcine\b|libro|patrimonio|musica|danza|tradicion/,
  deportes: /futbol|gimnastica segoviana|baloncesto|balonmano|atletismo|carrera popular|maraton|ciclismo|\bliga\b|campeonato|club deportivo|tenis|padel|deportista|jornada \d/,
};
// Deportes y cultura no interesan salvo que haya un suceso
// Deporte que sí es noticia para la unidad: incidentes, violencia, protestas
const DEPORTE_RES = /\b(tercera federacion|segunda federacion|primera federacion|tercera rfef|regional preferente|division de honor|entrenador del|el tecnico del|jornada \d+ de liga|liga (femenina|endesa|asobal)|futbol sala|balonmano|baloncesto|clasificacion de la liga|ascenso de categoria)\b/;
// Sección de deportes en la dirección de todos los enlaces del grupo
const enDeportes = ms => ms.length > 0 && ms.every(m => /\/deportes?\//.test(String(m.url)));
const LIO_RE = /detenid|detencion|agresion|agredid|agrede|pelea|reyerta|tangana|trifulca|bronca|herid|incidentes|altercad|violencia|violent|insult|racis|xenofob|homofob|amenaz|denuncia|sancion|expulsad|protesta|firmas|concentracion|manifestacion|huelga|polemica|boicot|ultras\b|aficionados radicales|lanzamiento de objetos|bengala|policia|guardia civil|mossos|apuñal|apunal|arbitro agredido|suspendido por/;
// «Pelea por el ascenso», «amenaza el liderato», «golpe a la liga»…: lenguaje deportivo, no un incidente
const LIO_FIGURADO = /concentraci\w+ (de )?(\w+ ){0,2}(padel|tenis|futbol|baloncesto|balonmano|natacion|atletismo|ciclismo|escolar|deportiv\w*|jugador\w*|equipo|seleccion|deportistas|clubes?|categorias?)|\bpele\w* (por|para|hasta|contra|con) (el|la|los|las|un|una|su)? ?(ascenso|descenso|titulo|liderato|lider|permanencia|salvacion|playoff|plaza|puesto|podio|medalla|copa|liga|victoria|campeonato|primer\w*|segund\w*|tercer\w*|cabeza|zona|triunfo|pase|clasificacion|final)|(en|a|de) la pelea|(mantiene|sigue|continua|entra|vuelve|se mete|se une) (en |a )?la pelea|amenaz\w* (el|al|la|a la|con (el|la)) (liderato|lider|ascenso|podio|primer puesto|record|titulo)|golpe (a|en|sobre) la (liga|clasificacion|mesa)|protestas? (al|del) arbitro|sancion\w* (de|por) (\w+ )?(partidos?|tarjetas?|amarillas?|roja)/g;
const LIO_DEPORTIVO = { test: t => LIO_RE.test(String(t).replace(LIO_FIGURADO, " ")) };
const DEPORTE = /primer equipo|\bcampeon(a|es|as)? (regional|provincial|autonomic|nacional|de castilla|de espana|del mundo)|club .{0,20}orientacion|kick ?boxing|\bboxeo\b|\bdeportistas\b|\bmedallas\b(?! (al|del|de la) (merito|orden))|\bcross\b|\bsub-?\d{2}\b|\batleta\b|\bmaraton\b|media maraton|taekwondo|\bjudo\b|karate|atletismo|ciclismo|natacion|\bpadel\b|\btenis\b|open internacional|medallas? de (oro|plata|bronce)|\b(dos|tres|cuatro) (oros|platas|bronces)\b|\bbronces? para\b|convocad\w* (por primera vez )?con el|gala del deporte|premios? (al|del) deporte|convocad\w* (por|con) (espana|la seleccion)|seleccion (espanola|absoluta|nacional)|colista|triunfo copero|\bcopero\b|\bel nava\b(?! de)|\bal nava\b(?! de)|entrenador|fichaj|\bjugador(es|as)?\b|goleador|(primera|segunda|tercera) (division|rfef|federacion)|division de honor|\bliga asobal|playoff|eliminatoria|copa del rey|\bsegosala\b|\bnava\b (se|cae|gana|vence|pierde|suma|empata)|unami|naturpellet|balonmano nava|cochinillo segoviano|bigmat|\bc\.?d\.? |\bcf\b|\bud\b |gimnastica segoviana|\bsegoviana\b|segosala|futbol|baloncesto|balonmano|voleibol|atletismo|ciclismo|\bliga\b|jornada \d|derbi|\bgol(es)?\b|victoria|derrota|empate|clasificacion|campeonato|torneo|seminci|exposicion|libro|novela|teatro|cine\b|museo/;
// Solo eventos que mueven mucha gente y pueden necesitar dispositivo de seguridad
const EVENTO = /fiestas (patronales|de |en honor|del )|fiesta patronal|encierros?|toros|capea|novillada|concentracion motera|motoristas|festival|macroconcierto|concierto multitudinario|romeria|carrera popular|marcha (popular|reivindicativa)|botellon|partido de alto riesgo|multitudinari|miles de (personas|visitantes|asistentes)|macrofiesta|\brave\b|fiesta ilegal/;
// Ocio y planes sin interés para la unidad
const EVENTO_NO = /halloween|pasaje del terror|taller|concurso|disfraces|infantil|gastronom|jornadas|exposicion|mercado|cuentacuentos|ruta |visitas? guiada|charla|conferencia|presentacion|libro|cabalgata|contrato|feria de (ganado|artesania|muestras)|solidari/;
// IMPORTANTE (rojo): solo lo grave de verdad, y decidido por el titular
const UTILES_GLOBAL = ["policial", "social", "medioambiente", "politica", "emergencias", "autoridades"];
const ALTA = /(herid|agre|atac|apunal|muert|mata)\w* .{0,40}arma blanca|\bnavajazos?|\bpunaladas?|(arranca\w*|destroz\w*|vandaliz\w*|queman?|rajan?|pintadas? (en|contra)).{0,40}(carteles|sede|caseta|carpa|furgoneta) (electoral|del (pp|psoe|vox|sumar|podemos|iu))|ataque a la sede|escrache|boicot\w* (a|al|el) (mitin|acto)|reventar (el|un) (mitin|acto)|incidentes? en (el|un) (mitin|acto electoral)|agresion a (un|una) (candidat|interventor|apoderad|militante)|amenazas? a (un|una|la|el) candidat|embist\w* (al|a un|a una|contra|el|la)? ?(coche|vehiculo|patrulla|turismo) de (la )?(guardia civil|policia)|embisten a (la )?(guardia civil|patrulla|agentes)|atropell\w* a (un|una|dos|varios)? ?(agente|guardia civil|policia)|agentes? herid|guardias? civil(es)? herid|atentado contra (la )?autoridad|persecucion|se dan a la fuga|huyen de la guardia civil|(preso|interno|recluso)s? (lesiona|agrede|ataca|hiere)|funcionarios? (de prisiones )?(agredid|herid|lesionad)|ransomware|secuestro de datos|ataque informatico (a|al|contra)|hackean (la|el|los)|amenazas? de bomba|fabricar (una )?bomba|artefacto explosivo|bomba casera|ciberataques? (a|contra|desde)|yihadis|terroris|radicalizad|celula (yihadista|terrorista)|sabotaje|robo de cobre|cable de cobre|\bdron(es)? (sobre|en) (la )?(prision|carcel|centro penitenciario)|ciberataque|detenidos|\d+ detenid|detenid[oa]s? (tras|por) (agred|apunal|atrac|robo con|violen|trafic|amenaz|abus(o|os|ar|aba|aron|ada|ado|ador)\b|agresion)|detencion de (una banda|varios)|agresion|agredid|apunal|acuchill|reyerta|pelea multitudinaria|tiroteo|disparo|violencia de genero|violencia machista|asesin|homicid|mata a|muerte violenta|cadaver|robo con violencia|atraco|okupa|ocupacion ilegal|banda (latina|juvenil|organizada|criminal)|trinitarios|organizacion criminal|delito de odio|\boperacion (de la guardia civil|antidroga|policial)|desarticula|incautad|narcotrafic|manifestacion|concentracion (de|contra|en|frente|ante|convocada)|se concentrar|se manifestar|convoca(n|do|da)? (una |la )?(concentracion|manifestacion|huelga|protesta|movilizacion|tractorada|marcha)|huelga (indefinida|general)|tractorada|corte de (la )?(carretera|via|autovia)|cortan la|encierro (de|en) protesta|se encierran|desalojo|desahucio|disturbios|altercados|enfrentamiento|cargas policiales|pintadas|\bultras\b|ultraderech|neonazi|esvastica|fallec|muere|murio|muertos?\b|mortal|herido grave|heridos graves|incendio|desaparecid|rescat|evacuad|explosion|derrumbe|visita (del|de la) (ministr|president|rey|reina|vicepresident)|felipe vi|\bel rey\b|mitin|\bvertidos?\b|peces muertos|muerte de peces/;
// Actos de recuerdo con carga política (franquismo, memoria histórica, terrorismo, partidos): sí son importantes
const ACTO_RECUERDO = /homenaje|exaltacion|marcha|monolito|cruz|recuerda a|en (el )?recuerdo|minutos? de silencio|aniversario|conmemora|ofrenda|misa|funeral|acto (de|en|por)|memoria de|placa|monumento|concentracion|exhumacion|fosa/;
const POLITIZADO = /onesimo|redondo|\bjons\b|labajos|franquis|falang|jose antonio|primo de rivera|\bcaidos\b|cruz de los caidos|memoria (historica|democratica)|fusilad|represaliad|represion|\bfosas?\b|exhumac|guerra civil|republican|brigadist|exaltacion|simbolog|18 de julio|\b20-?n\b|20 de noviembre|francisco franco|caudillo|dictadura|dictador|victimas del terrorismo|victimas de eta|\beta\b|\bultras?\b|neonazi|nostalgic|organizad[oa] por (vox|el pp|el psoe|podemos|iu|sumar|falange)|\bvox\b|carlist|monarquic|nacionalcatolic/;
// Nunca importante: actos de recuerdo y conmemoración (salvo los politizados)
const NECRO = /\b(muere|fallece|fallecimiento de|adios a|ultimo adios|luto por)\b/;
const MUERTE_SUCESO = /accidente|atropell|incendio|choque|colision|vuelc|ahog|asesin|homicid|herid|apunal|disparo|agresion|violencia|cadaver|arrollad|electrocut|desaparecid|detenid|precipit|autopsia|suicid|extranas circunstancias|sin vida|siniestro|intoxic|explosion|derrumb|sepultad|aplastad/;
const MUERTO_ANONIMO = /\b(muere|fallece)n? (a los \d+ anos )?(en [a-z ]{3,30} )?(un|una|el|la|dos|tres|cuatro|cinco|varios|varias|\d+) (hombre|mujer|joven|varon|persona|vecin|conductor|motorista|motociclista|ciclista|peaton|trabajador|operari|ancian|nin[oa]|menor|bebe|octogenari|septuagenari|nonagenari|camionero|cazador|senderista|montaner|agricultor|ganadero|pastor|temporero|migrante|pres[oa]|recluso|intern[oa]|pasajer|ocupante)/;
const OBITUARIO = /(muere|fallece|fallecimiento|adios a).{0,60}(alcalde|exalcalde|concejal|maestr[oa]|parroco|sacerdote|durante \d+ anos)/;
const NO_ALTA = /(muere|fallece|fallecimiento|adios a)(?!.*(accidente|atropell|incendio|choque|colision|ahog|asesin|herid|agresion|violencia)).{0,60}(alcalde|exalcalde|concejal|maestr[oa]|parroco|sacerdote|durante \d+ anos)|homenaje|recuerda a|en (el )?recuerdo|minutos? de silencio|guarda silencio|aniversario|conmemora|ofrenda|misa|funeral|condolencias|luto|memoria de|placa en honor|juzgado especializado|tendra un juzgado|(crea|creara|nuevo) (un )?juzgado|aniversari|^«[^»]+»$/;

const SERVICIO = /rutas? escolar|transporte escolar|fibra|cobertura|internet|telefonia|\bmovil\b|operad[oa]s?\b|quirurgic|cirugia|intervenciones|sanidad|sanitari|hospital|centro de salud|consultorio|medic[oa]s?\b|urgencias|pediatr|ambulancia|colegio|escuela|instituto|aulas?\b|profesor|docente|transporte|autobus|\btren(es)?\b|cercanias|renfe|\bave\b|estacion|carretera|servicio postal|correos|cajero|banco|farmacia|residencia/;
const SERVICIO_MAL = /siguen sin|sigue sin|sin (fibra|cobertura|internet|servicio)|agravio|falta de|sin medico|sin pediatra|deficit|colapso(?! de la covid)|cierre|cierra|recorte|suprim|lista[s]? de espera|espera media|saturad|caos|retrasos|cancelacion|cancelad|denuncia|reclama|exige|quejas|abandono|olvido|indignac|precari|desmantel/;
const VISITA = /visita|visito|visitan|visitara|recorre|recorrio|recorrera|inaugur|\bpresid(e|io|ira)\b|\basist(e|io|ira)\b|acompan|se reun|reunion con|mitin|acto |participa|estara en|llega a|en su paso por/;
const CARGO = /alcalde(sa)? de (madrid|valladolid|salamanca|avila|burgos|leon|zamora|palencia|soria|barcelona|sevilla|valencia)|almeida|(?<!navares de )ayuso(?! (de|del) )|\bministr|president|vicepresident|consejer|delegad|subdelegad|secretari[oa] (de estado|general)|director general|procurador|senador|diputad|candidat|cabeza de lista|lider|portavoz nacional|el rey|la reina|felipe vi|princesa|manueco|abascal|feijoo|sanchez|yolanda diaz|alcalde de segovia/;
const CONFLICTO = /rechaz|oposicion|se oponen|en contra|contra (la|el|los|las)|alegaciones|plataforma|vecinos (denuncian|protestan|se oponen|reclaman|rechazan|se movilizan|critican|alertan|exigen|recogen firmas|se concentran|estallan|en pie de guerra)|protesta|moratoria|frenar|paraliz|suspende|denuncia|polemica|recurso|tribunal|concentracion|manifestacion/;
// Actividades y gestión sin interés para el servicio, aunque usen palabras como «moviliza» o «reivindica»
const SIN_INTERES = /\boposiciones\b|\d+ plazas\b|bolsas? de (trabajo|empleo)|proceso selectivo|bonific\w* (de )?(los )?peajes|basuraleza|(retirada|recogida|retirar|recoger) (de )?(residuos|basura)|jornada de limpieza|limpieza (de|del) (arroyo|rio|ribera)|pueblos mas bonitos|real academia|nuevo curso academico|reivindica (el )?patrimonio|reivindica el valor|inaugura el curso|jornadas abiertas|ciclo de (conferencias|charlas)|reparto de sal|metodologia bim|sector de la construccion|construccion en segovia|eficiencia energetica|sal para (el )?hielo|fundentes|naturalistas|censo de (otono|buitre|aves)|anillamiento|concurso de (microrrelatos|relatos|cuentos|dibujo|pintura|fotografia|carteles|redaccion|poesia)|carcel[- ]centro de creacion|centro de creacion|plantacion de arboles|nuevas? (encinas|arboles|pinos)|conferencias sobre|cursos gratuitos|embalses?\b.{0,40}\b(retroced|se situan|por debajo|por encima|niveles? de|reservas|al \d+ ?%|media de)|falta de lluvias|(acaba|alivia|pone fin) (con )?(la )?(sequia|falta de lluvia)|diocesis\b.{0,30}alquila|tareas pendientes de|fallecimientos mas que nacid|mas (muertes|defunciones|fallecimientos) que nacimientos|saldo vegetativo|(rendira|rinde|rindio|rinden) homenaje|dara su nombre a|(aprueba|aprobo|aprobara) (un|el|su) presupuesto|presupuesto record|enmiendas? (a|al|a los) (los )?(presupuestos|pgc)\b|(jornadas?|talleres?|cursos?|charlas?)\b.{0,30}\b(para|de|sobre) (aprender|prevenir|cuidar|formar|sensibiliz)|aprender a (cuidar|prevenir)|(reacondiciona|acondiciona|mejora|arregla|adecenta|limpia)\w*\b.{0,40}\b(sendas?|senderos?|caminos? (natural|rural)|rutas? (natural|verde))|\d+ anos (reivindicando|de historia|al servicio)|medio siglo (de|reivindicando)|(rescatan?|rescate|salvan?)\b.{0,30}\b(perr\w*|gat[oai]\w*|cachorr\w*|animal\w*|caballo|vaca|oveja)|cumple (\w+ )?(cincuenta|cuarenta|treinta|veinticinco|cien|\d+) anos|\d+o? aniversario|aniversario de su (nacimiento|fundacion|creacion)|^recordando a|^in memoriam|^semblanza|ingresan? \d+ (casos|asuntos)|\d+ (casos|asuntos) nuevos|(perros?|gatos?|mascotas?|animales|cachorros?)\b.{0,60}\b(adopcion|adoptar|buscan (familia|hogar|casa)|refugio|protectora)|(adopcion|adoptar|protectora|refugio)\b.{0,40}\b(perros?|gatos?|mascotas?|animales)|orines|excrementos|(cacas?|heces) de (perro|mascota)|ordenanza de (civismo|limpieza|tenencia)|programa de actividades|conmemora el 25n|actividades (por|para) la igualdad|embalses?\b.{0,40}\b(apenas|notan|lluvias|capacidad|ganan|pierden|suben|bajan)|fomentar la igualdad|(recursos|materiales|talleres?|charlas?|jornadas?|campana) (para|de|sobre) (fomentar|la igualdad|prevenir|la prevencion|sensibiliz)|en su (primera|segunda|tercera|cuarta|quinta|sexta|\w+ma|\d+\w?) edicion|ruta (mototuristica|motera|cicloturista|senderista)|(semana|dias|jornadas?) de (lluvia|frio|calor|nieve)|lluvia persistente|(se esperan|llegan|vuelven) (las )?(lluvias|heladas|nevadas)/;
const PREVENTIVO = /trafico (lento|denso|intenso)|retenciones|circulacion (lenta|densa)|circuitos escenicos|espectaculo|teatro|cuentacuentos|abiert[oa]s? al trafico|preve|prevision|peligro|riesgo|recomendaciones|recomienda|\boperacion (salida|especial|retorno)|regulacion del trafico|corte(s)? (de )?trafico|bando|aviso amarillo|alerta amarilla|campana de|dispositivo especial|desplazamientos|accesos al cementerio|ruta/;
const SUCESO = /herid|fallec|muere|murio|muert|accidente|colision|choque|atropell|incendio (en|declarado|forestal en|de una|de un)|arde|rescat|desaparecid|evacu|derrumbe|explosion|calcinad|vuelco|salida de via/;
const CONFLICTO_POL = /embarg|\bdeudas?\b|imputad|investigad|juzgad|condenad|fraude|irregularidad|malversa|prevaricac|manipul|propaganda|desinform|injerencia|\bespias?\b|espionaje|ciberataque|polemica|critica|denuncia|enfrent|tension|dimi|censura|acusa|reprocha|bronco|crispa|abandona|expuls|imputad|querella|candidat|elecciones|electoral|29n|mitin|campana|protesta|exige|reclama|rechazo|pide la|tumba|bloque|veta|oposicion/;
// En la capital solo siguen en rojo las visitas de cargos y los incidentes en la cárcel
const altaEnCapital = (tt, cats) => (cats.includes("autoridades") && VISITA.test(tt) && CARGO.test(tt)) || /centro penitenciario|\bcarcel|\bprision|\bpresos?\b|funcionario de prisiones/.test(tt)
  // Agentes o bomberos heridos, atendidos o intoxicados en un servicio
  || /\b(herid|lesionad|atendid|hospitalizad|intoxicad)[oa]s? (\w+ ){0,2}(policias?|agentes?|guardias? civil(es)?|bomber[oa]s?)\b|\b(policias?|agentes?|guardias? civil(es)?|bomber[oa]s?) (\w+ ){0,1}(herid|lesionad|atendid|hospitalizad|intoxicad)[oa]s?\b/.test(tt)
  // Gente en la calle (manifestaciones, concentraciones, huelgas) y violencia: importantes también en la capital
  || (cats.some(c => ["social", "policial"].includes(c)) && /manifestacion|concentracion (de|contra|en|frente|ante|convocada)|se concentrar|se manifestar|arma blanca|navajazo|punalada|huelga\b.{0,50}\ben segovia\b|tractorada|cargas policiales|disturbios|altercados|enfrentamiento|\bultras\b|neonazi|agresion|agredid|apunal|acuchill|reyerta|atraco|robo con violencia|asesin|homicid|okupa|yihadis|terroris|desarticula/.test(tt));
// En el texto (no en el titular), estas palabras solas no hacen que una noticia sea de un tema
const DEBIL_TEXTO = /^(operacion\w*|consejer\w*|concejal\w*|alcald\w*|diputad\w*|procurador\w*|senador\w*|gobierno|junta|pleno|subdelegad\w*|delegad\w*|president\w*|partido|policia|trafico|inmigra\w*)$/;
function fuerteEnTexto(k, t) {
  const re = new RegExp(PATRONES[k].source, "g"); let m;
  while ((m = re.exec(t))) { if (!DEBIL_TEXTO.test(m[0].trim())) return true; if (m[0] === "") re.lastIndex++; }
  return false;
}
// «Nombre Apellido, presidente de …» (con o sin punto): pie de una entrevista, no una noticia
const ENTREVISTA_TIT = /^[A-ZÁÉÍÓÚÑ][a-záéíóúñü]+( [A-ZÁÉÍÓÚÑ][a-záéíóúñü]+){1,3}, (presidente|presidenta|secretari[oa]|concejal[a]?|director[a]?|portavoz|gerente|coordinador[a]?|responsable|vicepresident[ea]|teniente de alcalde|tesorer[oa]|fundador[a]?|propietari[oa]|fotograf[oa]|escritor[a]?|entrenador[a]?)\b[^.]*\.?$/;
const RESULTADOS_PUEBLO = /\bconsulta (el|los|tu|su) (resultado|local de votacion|colegio electoral)|^resultados? en [a-z]|\bganador de las elecciones\b|^elecciones (generales|municipales|autonomicas|europeas)?\s*\d{4}\s*[-–:]\s*(congreso|senado)|\b(congreso|senado)\s*[-–]\s*municipio de\b|^resultados? (de las )?elecciones\b.{0,40}\ben (?!la provincia|segovia$)|\bresultados? (electorales )?(del?|en) (municipio|pueblo|localidad)\b|^(asi|como) (ha )?votado\b|^quien (ha )?ganado (las elecciones )?en\b|\bescrutinio\b.{0,30}\b(municipio|mesa)/;
function clasifica(titulo, texto, municipio, soloTitulo = false) {
  // Las webs de ayuntamientos se juzgan solo por el titular (sus textos son avisos y bandos)
  if (soloTitulo) texto = "";
  // Prevención de incendios (cuadrillas antiincendios, bases o campañas contra incendios): no es un incendio
  const sinPrev = x => x.replace(/\banti-?\s?incendios?\b|\b(bases?|brigadas?|cuadrillas?|operativo|dispositivo|medios|plan|campana|lucha|prevencion|helicopteros?) (de |contra )(los )?incendios( forestales)?\b/g, "antiinc").replace(EN_PLENO, "en ");
  const t = sinPrev(norm(titulo + " " + texto));
  const tt = sinPrev(norm(titulo));
  const UTILES = ["policial", "social", "medioambiente", "politica", "emergencias", "autoridades"];
  // Entrevistas de radio: el titular es solo el nombre y el cargo del invitado («César Acebes, presidente de la UCCL.») o «Entrevista con…»
  if (ENTREVISTA_TIT.test(String(titulo).trim()) || /^entrevista (con|a)\b/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // «Rescatar del olvido» una tradición no es un rescate; el mensaje de Navidad del rey se da por televisión, no es una visita
  if (/rescat\w+ del olvido|(mensaje|discurso) (navideno|de navidad|de nochebuena)/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Escapadas, aves del año, causas de muerte (estadística) y recogidas solidarias
  if (/\b(pueblos?|lugares|rincones|planes|sitios)\b.{0,30}\bpara (visitar|descubrir|una escapada)|\bave del ano\b|causas? de (defuncion|muerte|mortalidad)\b.{0,20}\ben (segovia|la provincia|castilla)|\ba beneficio de(l)?\b|\b(escribir|presenta|publica) (el|un|su) (nuevo |primer )?libro\b/.test(tt)
    && !/detenid|estafa|fraude|protesta|denuncia|herid|accidente/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Simulacros (de incendio, de evacuación…): no son sucesos
  if (/simulacro|\bsimulad[oa]\b|bomber\w* .{0,20}(ponen?|pusieron|puso) a prueba|(ponen?|puso) a prueba a (los )?bomber/.test(tt) && !/herid|fallec|muere|detenid|real\b/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Estadísticas de nacimientos y defunciones (dicen «mueren» pero no son sucesos)
  if (/nacen mas|mas nacimientos|mueren mas .{0,30}que nacen|nacimientos (que|y) (defunciones|muertes)/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Avisos, espectáculos y trámites de personal de los ayuntamientos
  if (/^\W*(aviso|bando)\b|\bcorte de (agua|luz|suministro)\b/.test(tt) && !/herid|fallec|incendio|rotura grave|contamina|no apta/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  if (/^\W*espectaculo\b|toma de posesion de (\w+ ){0,2}(empleados|funcionari\w*|trabajador\w*|auxiliar\w*|administrativ\w*)/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Resultados electorales de cada municipio (fichas de escrutinio pueblo a pueblo): se ven todos de golpe en las webs de resultados
  if (RESULTADOS_PUEBLO.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  if (DEPORTE.test(tt) && !LIO_DEPORTIVO.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Deporte que solo se ve en la entradilla (p. ej. «Podemos competir…», entrevista a un entrenador)
  if (DEPORTE_RES.test(t) && !LIO_DEPORTIVO.test(t)) return { categorias: [], relevancia: "baja", descartar: true };
  if (/^fs |\bf\.?s\.? |futbol sala|\bcd |\bud |\bcf |\bc\.d\.|club deportivo|segunda (division|rfef)|tercera (division|rfef)|regional preferente/.test(tt) && !LIO_DEPORTIVO.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  if (/\b(aviso|alerta)s? (amarill|naranja|roj)/.test(tt) && (!/segovia/.test(tt) || !/naranja|roj/.test(tt))) return { categorias: [], relevancia: "baja", descartar: true };
  // Selección y futbolistas: deporte aunque el titular no lo diga claro («vuelve a la Selección»)
  if ((/\bseleccion\b|seleccionador/.test(tt) || /\b(jugador|futbolista|delantero|centrocampista|portero|seleccionador)\b/.test(tt)) && /jugador|futbol|seleccionador|partido|liga|gol|equipo|club/.test(t) && !LIO_DEPORTIVO.test(t)) return { categorias: [], relevancia: "baja", descartar: true };
  // Concursos y certámenes culturales («rescatar la memoria gastronómica», relatos, fotografía…): «rescatar» aquí no es un rescate
  if (/concurso de (relatos|cuentos|microrrelatos|poesia|fotografia|pintura|dibujo|carteles|escaparates|belenes|tapas|pinchos|cocina|disfraces)|certamen (de |literario|nacional de )|premio (literario|de (poesia|novela|relato|pintura|fotografia))|rescat\w+ (la |el )?(memoria|patrimonio|tradicion|receta|oficio|legado|historia)|memoria gastronomica/.test(tt + " " + norm(texto || "").slice(0, 200)) && !/fraude|denuncia|detenid|polemica|plagio/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Necrológicas («Fallece Fulano, presidente del club…»): muerte natural de una persona conocida. No es suceso ni interesa.
  // Sí siguen entrando las muertes en sucesos (accidente, incendio, crimen…), las de alguien sin nombrar («muere un hombre…»)
  // y las de cargos públicos o agentes.
  if (NECRO.test(tt) && !MUERTE_SUCESO.test(t) && !MUERTO_ANONIMO.test(tt) && !/alcalde|concejal|diputad|senador|procurador|subdelegad|consejer|ministr|guardia civil|policia|agente|militar|bombero/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Homenajes y reconocimientos a personas (psicólogos, músicos, vecinos…): fuera. Siguen entrando los politizados
  // (franquismo, memoria histórica), los de víctimas y los que traen polémica o protesta
  if (/\bhomenaje\w*|acto de reconocimiento|reconocimiento (a|al) (la )?(trayectoria|labor|profesional|figura)|rinde tributo/.test(tt) && !POLITIZADO.test(t)
    && !/victima|violencia|terror|asesin|atentado|agresion|machista|polemica|critica|rechaz|protesta|concentracion|denuncia/.test(t)) return { categorias: [], relevancia: "baja", descartar: true };
  let categorias = UTILES.filter(k => PATRONES[k].test(tt));
  // Visitas y actos de cualquier cargo político: verbo de visita/acto en el titular y un cargo en la noticia
  if (!categorias.includes("autoridades") && VISITA.test(tt) && CARGO.test(t)) categorias.unshift("autoridades");
  // Actos públicos de recuerdo o repulsa (minutos de silencio, vigilias, concentraciones de repulsa): gente en la calle
  if (!categorias.includes("social") && (!/minutos? de silencio/.test(tt) || /violencia|asesin|terror|atentado|machista|agresion|odio/.test(t) || POLITIZADO.test(t)) && /minutos? de silencio|concentracion de (repulsa|condena)|vigilia|homenaje a (las )?victima|ofrenda floral|recuerda a .{0,40}con/.test(tt)) categorias.unshift("social");
  // Servicios públicos con problemas (sanidad, educación, transporte): fuente habitual de protestas
  if (!categorias.includes("social") && SERVICIO.test(tt) && SERVICIO_MAL.test(tt)) categorias.unshift("social");
  // Energía, macrogranjas, campo, inmigración...: cuentan como conflicto solo si hay rechazo o protesta
  if (!categorias.includes("social") && PATRONES.proyecto.test(t) && CONFLICTO.test(t)) categorias.unshift("social");
  // Biogás y biometano: siempre interesan, aunque aún no haya rechazo (es lo que suele acabar en plataformas y alegaciones)
  if (BIOGAS.test(tt) && !categorias.some(c => ["medioambiente", "social"].includes(c))) categorias.push("medioambiente");
  // Convocatorias en la calle por el 25N, el 8M…
  if (convocaCalle(tt) && !categorias.includes("social")) categorias.unshift("social");
  const porTexto = !categorias.length;
  if (!categorias.length && !OCIO_TIT.test(tt)) categorias = UTILES.filter(k => k !== "medioambiente" && fuerteEnTexto(k, t) && (k !== "emergencias" || /accidente|herid|fallec|muere|murio|incendio|rescat|desaparecid|evacu|colision|atropell|vuelco|explosion|derrumbe/.test(t))).slice(0, 2);
  if (/minutos? de silencio|guarda silencio|en (el )?recuerdo|homenaje|condolencias|luto/.test(tt)) categorias = categorias.filter(c => c !== "emergencias");
  if (EVENTO.test(tt) && !EVENTO_NO.test(tt)) categorias.push("eventos");
  categorias = categorias.slice(0, 3);
  let relevancia = "baja";
  const politizado = ACTO_RECUERDO.test(tt) && POLITIZADO.test(t);
  if (politizado) { categorias = [...new Set(["social", "politica", ...categorias])].slice(0, 3); relevancia = "alta"; }
  else if (ALTA.test(tt) && !NO_ALTA.test(tt) && categorias.some(c => ["policial", "social", "emergencias", "autoridades", "medioambiente"].includes(c))) relevancia = "alta";
  else if (categorias.includes("autoridades") && VISITA.test(tt) && CARGO.test(tt) && !NO_ALTA.test(tt)) relevancia = "alta";
  else if (categorias.length) relevancia = "media";
  // Relleno que no interesa aunque toque un tema útil:
  // - estadísticas electorales (votantes en el extranjero, censo, sorteo de mesas)
  if (/votantes|electores|censo electoral|\bcera\b|sorteo de (las )?mesas/.test(tt) && !categorias.some(c => ["policial", "social", "autoridades"].includes(c))) return { categorias: [], relevancia: "baja", descartar: true };
  // - avisos preventivos de tráfico y emergencias: solo cuentan los sucesos reales
  if (OBITUARIO.test(tt) && !/accidente|atropell|incendio|choque|colision|ahog|herid|apunal|disparo|asesin|agresion|violencia/.test(tt)) categorias = categorias.filter(c => c !== "emergencias");
  if (categorias.every(c => c === "emergencias") && PREVENTIVO.test(tt) && !SUCESO.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Estadísticas demográficas y trámites electorales (mesas, locales): fuera aunque digan «fallecimientos» o «elecciones»
  if (/cuantos votos (son|cuesta|vale)|fallecimientos mas que nacid|mas (muertes|defunciones|fallecimientos) que nacimientos|saldo vegetativo|nacimientos y defunciones|defunciones y nacimientos|natalidad|primera maternidad|fecundidad|indice de envejecimiento|esperanza de vida|locales electorales|secciones,? mesas|relacion (definitiva )?de (secciones|mesas)/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // Animales en adopción: fuera aunque digan «rescate» (el maltrato o abandono denunciado sí entra)
  if ((/(perros?|gatos?|mascotas?|animales|cachorros?)\b.{0,60}\b(adopcion|adoptar|buscan (familia|hogar|casa))/.test(tt) || /(rescatan?|rescate|salvan?)\b.{0,30}\b(perr\w*|gat[oai]\w*|cachorr\w*|animal\w*|caballo|vaca|oveja)/.test(tt)) && !/maltrat|abandon|investigad|detenid|denuncia/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  if (SIN_INTERES.test(tt) && !SUCESO.test(tt) && !/protesta|concentracion|manifestacion|denuncia|contra (el|la|los) (proyecto|planta|cierre)/.test(tt)) return { categorias: [], relevancia: "baja", descartar: true };
  // - gestión municipal de la capital sin conflicto (contratos, ordenanzas, urbanismo...)
  if (municipio === "Segovia" && categorias.length && categorias.every(c => c === "politica") && !CONFLICTO_POL.test(tt)
    && !/\bmitin\w*|ayusomania|\b(buxade|abascal|feijoo|manueco|almeida|montserrat|tellado|gamarra|(?<!navares de )ayuso(?! (de|del) )|puente)\b/.test(tt) && !(EN_CAMPANA() && ELECTORAL_ACTO.test(tt))) return { categorias: [], relevancia: "baja", descartar: true };
  // Previsiones y avisos generales (peligro de incendios, operación salida...) no son urgentes
  if (relevancia === "alta" && /peligro|riesgo|preve|prevision|prevencion|campana de|\boperacion (salida|especial)|recomendaciones/.test(tt) && !/detenid|herid|fallec|muere/.test(tt)) relevancia = "media";
  if (municipio === "Segovia" && relevancia === "alta" && !politizado && !altaEnCapital(tt, categorias)) relevancia = "media";
  relevancia = rebajaDiaSenalado(tt, relevancia);
  return { categorias, relevancia, porTexto: porTexto && !politizado, noAlta: NO_ALTA.test(tt) && !politizado, politizado };
}

/* Fecha de convocatoria: "el próximo sábado", "el 14 de noviembre", "a las 19:00" */
const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
const DIAS = ["domingo","lunes","martes","miercoles","jueves","viernes","sabado"];
const CONVOCA = /convoca|manifesta|concentrara|protestara|movilizara|convocatoria|concentrac|manifestac|huelga|paros|pleno|marcha|protesta|movilizac|tractorada|caravana|encierro|mitin|visita|visitara|acto |asamblea|recogida de firmas|cacerolada|celebrara|tendra lugar|se celebra|fiestas|encierros|concentracion motera|festival|romeria/;
const LETRA_MES = { E: 0, F: 1, S: 8, O: 9, N: 10, D: 11 }; // 11N, 4D... (solo letras sin ambigüedad)
const AGENDA_TITULO = /convoca|parar|paro (el|del|de)|llamad[oa]s a|jornada de (huelga|lucha|protesta)|manifesta|concentrac|protesta|huelga|paros|tractorada|caravana|encierro|cacerolada|mitin|visita|visitara|pleno|asamblea|marcha|movilizac|recogida de firmas|fiestas|encierros|concentracion motera|festival|romeria|acto (de|en|por|del)|encuentro con|mantendra (un|una)|homenaje|vigilia/;
// «En pleno centro», «en plena calle»: no es un pleno municipal ni una convocatoria
const EN_PLENO = /\ben plen[oa] (?=centro|casco|corazon|calle|dia|noche|verano|invierno|otono|primavera|navidad|siglo|campana|barrio|carretera|via)/gi;
function eventoDe(titulo, texto, publicada, categorias = []) {
  titulo = String(titulo || "").replace(EN_PLENO, "en "); texto = String(texto || "").replace(EN_PLENO, "en ");
  if (!categorias.some(c => ["social", "autoridades", "politica", "eventos"].includes(c))) return {};
  const tt = norm(titulo);
  // Convocatoria contada en el texto aunque el titular no la nombre ("ha convocado una concentración el próximo domingo...")
  const enTexto = /(ha|han|hemos) convocado (una|un) (concentracion|manifestacion|protesta|movilizacion|tractorada|cacerolada|marcha|huelga|recogida de firmas)|convoca(n)? (una|un) (concentracion|manifestacion|protesta|movilizacion|tractorada|cacerolada|marcha)/.test(norm(texto));
  if ((!AGENDA_TITULO.test(tt) && !enTexto) || /suspend|desconvoc|cancela|aplaza|anula/.test(tt)) return {};
  const t = norm(titulo + " " + texto);
  const tOrig = titulo + " " + texto;
  const base = new Date(fechaMadrid(publicada) + "T12:00:00");
  let pasada = false; // la fecha que cita ya ha pasado: es una crónica, no una convocatoria
  const conAnio = f => { if (f < base) { f.setFullYear(f.getFullYear() + 1); if ((f - base) / 864e5 > 120) pasada = true; } return (f - base) / 864e5 > 120 ? null : f; };
  let f = null, m;
  if ((m = t.match(/\b(?:del?|el|los dias|dias)?\s*(\d{1,2})(?:\s*(?:y|al|-|a)\s*\d{1,2})?\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/))) {
    f = new Date(base); f.setMonth(MESES.indexOf(m[2]), +m[1]); f = conAnio(f);
    // «miércoles, 11 de diciembre» cuando el 11 de diciembre no es miércoles: errata del medio, la fecha no vale
    const ds = t.match(new RegExp("\\b(" + DIAS.join("|") + "),?\\s*(?:dia\\s*)?" + m[1] + "\\s+de\\s+" + m[2]));
    if (f && ds && DIAS[f.getDay()] !== ds[1]) f = null;
  } else if ((m = t.match(/\b(\d{1,2})[\/.-](\d{1,2})[\/.-](20\d{2})\b/)) && +m[2] >= 1 && +m[2] <= 12) {
    f = new Date(+m[3], +m[2] - 1, +m[1], 12); if (f < base) pasada = true; if (f < base || (f - base) / 864e5 > 120) f = null;
  } else if ((m = tOrig.match(/\b(\d{1,2})([EFSOND])\b/))) {
    f = new Date(base); f.setMonth(LETRA_MES[m[2]], +m[1]); f = conAnio(f);
  } else if ((m = t.match(/\b(?:este|el proximo|proximo|el)\s+(lunes|martes|miercoles|jueves|viernes|sabado|domingo)(?:,?\s*(?:dia\s*)?(\d{1,2}))?\b/))) {
    f = new Date(base);
    if (m[2]) { f.setDate(+m[2]); if (f < base) f.setMonth(f.getMonth() + 1); }
    else { const delta = (DIAS.indexOf(m[1]) - f.getDay() + 7) % 7; f.setDate(f.getDate() + delta); }
  } else if ((m = t.match(/\b(?:el|este|proximo)\s+dia\s+(\d{1,2})\b/))) {
    f = new Date(base); f.setDate(+m[1]); if (f < base) f.setMonth(f.getMonth() + 1);
  } else if (/\b(hoy|esta tarde|esta noche|este mediodia)\b/.test(tt)) f = new Date(base);
  else if (/\bmanana\b/.test(tt) && !/esta manana/.test(tt)) { f = new Date(base); f.setDate(f.getDate() + 1); }
  // Solo es convocatoria si el titular anuncia algo que va a pasar (no crónicas de lo ya ocurrido)
  const convocatoria = enTexto || /convoca|llama(n)? a|llamad[oa]s a|parar(a|an)? |pararan|jornada de (huelga|lucha|protesta)|pleno (extraordinario|ordinario)|anuncia|se concentrar(a|an)|se manifestar(a|an)|movilizar(a|an)|protestar(a|an)|secundar|visitara|participara|celebrara|preparan|proxim[oa]|mitin|tractorada|huelga (el|del|los|indefinida|general)|paros (el|los|del)|recogida de firmas/.test(tt);
  if (!f) return convocatoria && !pasada ? { convocatoria: true } : {};
  const h = t.match(/a las (\d{1,2})(?:[:.,](\d{2}))?\s*(?:h|horas)?/) || t.match(/\b(\d{1,2})[:.](\d{2})\s*(?:h|horas)\b/);
  const out = { fecha_evento: f.toISOString().slice(0, 10) };
  if (convocatoria) out.convocatoria = true;
  if (h && +h[1] < 24) out.hora_evento = String(h[1]).padStart(2, "0") + ":" + (h[2] ?? "00");
  return out;
}

const MENCIONA_SEGOVIA = new RegExp("segovia|" + MUNICIPIOS.filter(m => !AMBIGUOS.has(m) && m.length > 5).map(m => reEsc(norm(m))).join("|"));

/* ------------------------------------------------------------------ */
/* Agrupar duplicados                                                  */
/* ------------------------------------------------------------------ */
const VACIAS = new Set("el la los las un una unos unas de del al a en y o u que se su sus por para con sin sobre tras ante entre como mas lo le les es son ha han segovia segoviano segoviana provincia".split(" "));
// Palabras distintas que en un titular significan lo mismo (para reconocer la misma noticia contada por varios medios)
const SINONIMOS = { carce: "carce", prisi: "carce", penit: "carce", lesio: "herid", herid: "herid", heric: "herid", recl: "carce", reclu: "carce", /* ni «inter» (internacional) ni «presi» (presidente) */
  incid: "alter", alter: "alter", agred: "agres", agres: "agres", detie: "deten", deten: "deten", arres: "deten", autob: "autob", bus: "autob", buses: "autob", urban: "urban",
  fallec: "muert", falle: "muert", muere: "muert", muert: "muert", murio: "muert", sinie: "accid", accid: "accid", colis: "accid", choqu: "accid", robar: "robo", roban: "robo", robo: "robo", robos: "robo", robad: "robo", hurto: "robo", alumb: "ilumi", ilumi: "ilumi", robab: "robo", robos: "robo", desva: "robo", sustr: "robo", grupo: "banda", banda: "banda", desma: "desar", desar: "desar", cae: "desar", coche: "vehic", vehic: "vehic", turis: "vehic", retie: "deten", reten: "deten", zbe: "zbe", emisi: "zbe", quema: "incen", fuego: "incen", arde: "incen", ardio: "incen", intox: "intox", comie: "inici", arran: "inici", preso: "carce", presos: "carce", candi: "candi", escan: "candi", "escañ": "candi", concu: "candi", lista: "candi", estac: "tren", guiom: "tren", paros: "huelg", tren: "tren", trene: "tren", maqui: "tren", navaj: "arma", cuchi: "arma", pisto: "arma", escop: "arma", movil: "movil", movile: "movil", telef: "movil" };
// Cargos que los titulares nombran de dos formas ("el alcalde de Madrid" / "Martínez-Almeida"): misma palabra clave
const MISMA_PERSONA = [[/alcalde de madrid|martinez-almeida|\balmeida\b/, "almeida"], [/presidente de la junta|\bmanueco\b/, "manueco"], [/presidenta de (la comunidad de )?madrid|\bayuso\b/, "ayuso"],
  [/presidente del gobierno|pedro sanchez/, "psanchez"], [/lider del pp|\bfeijoo\b/, "feijoo"], [/lider de vox|\babascal\b/, "abascal"], [/subdelegad[oa] del gobierno/, "subdelegado"], [/delegad[oa] del gobierno en castilla/, "delegado"]];
const personas = s => { const t = norm(s); return MISMA_PERSONA.filter(([re]) => re.test(t)).map(([, k]) => k); };
const tokens = s => new Set(norm(s).replace(/[^a-z0-9ñ ]/g, " ").split(/\s+/).filter(w => w.length > 2 && !VACIAS.has(w)).map(w => SINONIMOS[w.slice(0, 5)] || SINONIMOS[w] || w.slice(0, 5)));
// Si la noticia viene de un medio o ayuntamiento de un pueblo y no nombra otro, es de ese pueblo
const ORGANIZACIONES = new Set(FEEDS.filter(f => f.tipo === "organizacion").map(f => f.nombre));
// Medios de los que solo vale lo que nombra Segovia: los que NO tienen sección propia de Segovia (El Norte sí la tiene)
const SOLO_SI_MENCIONA = new Set(FEEDS.filter(f => f.soloSiMenciona && !FEEDS.some(g => g.nombre === f.nombre && !g.soloSiMenciona)).map(f => f.nombre));
const PUEBLO_DE_FUENTE = new Map(FEEDS.filter(f => f.pueblo).map(f => [f.nombre, f.pueblo]));
const soloOrganizacion = medios => medios.every(m => ORGANIZACIONES.has(m.nombre));
const soloAyto = medios => medios.every(m => /^(ayuntamiento|diputaci)/i.test(m.nombre));
// Noticias de otras provincias que se cuelan (accidentes en Ávila, pueblos de Valladolid cercanos...)
const FUERA = /\b(calle|cuesta|puente|puerta|viaducto) (de )?segovia,? (de|en) madrid\b|\b(inundacion\w*|incendio|temporal|riadas?|borrasca|danas?|crecidas?) (de|en) (avila|valladolid|madrid|burgos|soria|zamora|salamanca|leon|palencia|guadalajara|toledo|caceres)\b|\bcandidat\w* (de [a-z]+ )?por (avila|valladolid|madrid|burgos|soria|zamora|salamanca|leon|palencia|guadalajara|toledo|caceres)\b|\ben (cataluna|galicia|andalucia|pais vasco|euskadi|navarra|aragon|asturias|cantabria|extremadura|murcia|valencia|baleares|canarias|la rioja|castilla-la mancha|avila|valladolid|madrid|soria|burgos|toledo|guadalajara|leon|salamanca|zamora|palencia)\b|\bva-\d|\bav-\d|piedralaves|presa del horcajo|campaspero|\biscar\b|penafiel|portillo|arevalo|navas del marques|cantalapiedra|olmedo|vallisoletan\w*|\b(a|en) (benavente|salamanca|zamora|valladolid|burgos|leon|palencia|soria|avila|ponferrada|medina del campo|miranda de ebro|aranda de duero)( y (benavente|salamanca|zamora|valladolid|burgos|leon|palencia|soria|avila|ponferrada))?\s*$|burgales\w*|palentin\w*|salmantin\w*|zamoran\w*|abulense\w*|sorian[oa]s\b/;
const INTERNACIONAL = /\b(ucrania|rusia|kiev|moscu|putin|zelenski|gaza|israel|hamas|hezbola|iran|abu dabi|emiratos|siria|libano|venezuela|trump|casa blanca|otan|china|pekin|japon|corea|india|pakistan|afganistan|indonesia|filipinas|turquia|marruecos|argelia|egipto|libia|sudan|nigeria|mexico|argentina|brasil|colombia|peru|chile|cuba|haiti|estados unidos|eeuu|canada|reino unido|londres|paris|berlin|roma|bruselas|gansu|taiwan|tailandia|vietnam|nepal|bangladesh)\b/; // conflictos fuera: no son locales salvo que salga Segovia
// Otras ciudades de España: si salen en titular o resumen, la noticia no se supone de Segovia aunque la publique un medio local
const OTRA_CIUDAD = /\b(malaga|sevilla|barcelona|valencia|bilbao|zaragoza|murcia|alicante|cordoba|granada|cadiz|huelva|almeria|asturias|oviedo|gijon|coruna|vigo|pontevedra|canarias|tenerife|mallorca|ibiza|pamplona|logrono|san sebastian|vitoria|badajoz|caceres|albacete|ciudad real|jaen|tarragona|girona|lleida|castellon)\b/;
const NACIONAL_TREN = t => /maquinistas|\bouigo\b|\biryo\b|\badif\b|\brenfe\b/.test(t) && !/segovia|guiomar/.test(t);
// «…en Ávila y Segovia»: si el titular junta otra provincia con Segovia, también es nuestra
const OTRA_PROV_TIT = t => /\b(avila|valladolid|burgos|soria|zamora|salamanca|leon|palencia|madrid|guadalajara)\b/.test(norm(t).replace(/castilla y leon/g, "")) && !/segovia|segovian/.test(norm(t));
const fueraDeProvincia = (titulo, municipio) => !CONCRETO(municipio) && (FUERA.test(norm(titulo)) || OTRA_PROV_TIT(titulo) || (INTERNACIONAL.test(norm(titulo)) && !MENCIONA_SEGOVIA.test(norm(titulo)))) && !/\b(y|e|,) (la provincia de )?segovia\b|\bsegovia (y|e) /.test(norm(titulo)) ? "General" : municipio;
// Relleno que no aporta a la unidad aunque toque un tema de interés
const POL_CONFLICTO = /embarg|\bdeudas?\b|imputad|investigad|juzgad|condenad|fraude|irregularidad|malversa|prevaricac|junta electoral|manipul|propaganda|desinform|injerencia|\bespias?\b|espionaje|ciberataque|oposicion|acusa|critica|denuncia|exige|reprocha|polemica|bronco|tension|dimision|dimite|reprobac|mocion de censura|29n|elecciones|candidat|campana|mitin|abucheo|insultos|enfrentamiento|rechazo vecinal|vecinos/;
// Titulares de política nacional: si el texto nombra un pueblo de pasada, la noticia no es de ese pueblo
const UN_PUEBLO = /\b(un|una|del?|el) (pueblo|localidad|municipio|aldea|pedania)\b|localidad segoviana|pueblo segoviano/;
const NACIONAL_FIG = /^el gobierno\b|interministerial|ministr[oa]s?\b|\bsanchez\b|feijoo|\bgobierno central\b|consejo de ministros|moncloa|congreso de los diputados|oscar puente|\babascal\b|\bvox\b nacional/;
// Política nacional: entra como «Provincia» solo si el titular o el resumen tocan Segovia; si no, fuera (para eso están los Periódicos)
const ELECTORAL_PROV = /\b(diputados|senadores|escanos|encuesta|sondeo|candidaturas|reparto de)\b/;
const nacionalLugar = (titulo, resumen) => /segovia|segovian|mazarias|san rafael|guiomar/.test(norm(titulo + " " + (resumen || ""))) ? "Provincia" : "General";
const ESTADISTICA_ELECTORAL = /\bencuestas?\b|\bsondeos?\b|barometro|\bcis\b|cuantos votos (son|cuesta|vale)|votos (por|para) (un )?escano|locales electorales|secciones,? mesas|relacion (definitiva )?de (secciones|mesas)|votantes|votos (que )?(se quedaron )?sin representacion|censo|electores|sorteo de (las |los )?(mesas|miembros)|mesas electorales|(ser|tocado|eres) (de )?mesa|miembros de (las )?mesas?|sorteo (de )?(los )?miembros|voto por correo|\bcera\b|voto exterior|en el extranjero|participacion/;
const PREVENTIVO_EMERG = /preve|prevision|peligro|riesgo|recomendacion|consejos|\boperacion (salida|especial|retorno)|regulacion del trafico|accesos al cementerio|cortes? (de|del) trafico|corte trafico|desvios|\bbando\b|ruta |campana de|dispositivo especial/;
const INCIDENTE = /colapso|rotura de (la )?presa|riesgo de (rotura|desbordamiento)|desembalse de emergencia|accidente|herid|fallec|muere|murio|incendio (en|declarado|forestal en)|calcina|rescat|desaparecid|evacu|colision|atropell|vuelco|explosion|derrumbe|aviso (naranja|rojo)|alerta (naranja|roja)|nevada|inundac/;
// Campaña de las elecciones del 29N: atención especial a todo lo electoral en la provincia (hasta el 30-nov)
const EN_CAMPANA = () => fechaMadrid(new Date()) <= "2026-11-30";
const ELECTORAL_ACTO = /\b(pp|psoe|vox|iu|sumar|podemos|frente amplio|izquierda unida)( de segovia)? (apuesta|propone|promete|presenta|visita|se reune|se compromete|llevara|recorre|defiende|traslada|exige|reclama|respalda|apoya|se suma)\b|\b29n\b|ayusomania|elecciones|electoral|campana|candidat\w*|cabeza de lista|mitin\w*|\((vox|pp|psoe|sumar|podemos|iu|upl|se|frente amplio|xav)\)|pegada|papeletas|interventor|apoderad|debate|junta electoral|\b(pide|piden|pidio|pidieron|pedido|pedir) (el|su) voto\b/;
// Biogás y biometano: entran siempre (proyectos nuevos, información pública, alegaciones), salvo cursos y jornadas técnicas
const BIOGAS = /biog|biomet|digestion anaerobia/;
const BIOGAS_NO = /\bcursos?\b|jornadas? tecnicas?|congreso|\bferia\b|\btaller/;
// Convocatorias en la calle por el 25N, el 8M…: entran. Los programas de talleres, charlas o concursos, no
const DIA_REIVINDICATIVO = /\b(25-?n|8-?m)\b|25 (de )?noviembre|8 (de )?marzo|1 de mayo|violencia (de genero|machista)|dia (internacional )?de la mujer/;
const A_LA_CALLE = /concentra|manifesta|\bmarcha\b|movilizac|convoca|protesta|lectura (de|del) manifiesto|minutos? de silencio|cadena humana|✊/;
const CALLE_NO = /taller|charla|curso|concurso|microrrelato|exposicion|programa de actividades|\bcine\b|teatro/;
const convocaCalle = tt => DIA_REIVINDICATIVO.test(tt) && A_LA_CALLE.test(tt) && !CALLE_NO.test(tt);
// Días señalados (25N, 8M…): sus marchas y concentraciones son previsibles y van en la agenda, no en rojo,
// salvo que haya incidentes. Sus campañas y programas de actos institucionales no son noticia para la unidad.
const INCIDENTE_CALLE = /incidentes?|cargas|altercad|detenid|agresi|agred|enfrent|ultras|contramanifest|disturb|boicot|insult|pintadas/;
const DELITO_TT = /detenid|agresi|agred|asesin|mata|muere|fallec|herid|condena|juicio|juzgad|denuncia|absuel|alejamiento|investigad|maltrat/;
// Marcha o concentración cuyo titular lleva una fecha completa ya pasada («Manifestación… 28 diciembre 2026»): es la crónica, no un aviso
const MES_N = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const marchaPasada = tt => {
  const m = /manifestacion|concentracion|\bmarcha\b/.test(tt) && tt.match(/\b(\d{1,2}) (?:de )?([a-z]+) (?:de )?(20\d\d)\b/), i = m ? MES_N.indexOf(m[2]) : -1;
  return i >= 0 && `${m[3]}-${String(i + 1).padStart(2, "0")}-${m[1].padStart(2, "0")}` < fechaMadrid(new Date());
};
const rebajaDiaSenalado = (tt, rel) => rel === "alta" && marchaPasada(tt) && !INCIDENTE_CALLE.test(tt) ? "media" : rel === "alta" && DIA_REIVINDICATIVO.test(tt) && !INCIDENTE_CALLE.test(tt) && !DELITO_TT.test(tt) ? "media" : rel;
// «Carretera de Villacastín»: si el pueblo solo sale como nombre de carretera, no es el sitio de la noticia
// (corrige también lo que se leyó del cuerpo con la regla vieja y quedó guardado)
const soloComoCarretera = (texto, muni) => {
  const t = norm(texto), via = new RegExp("\\b(carretera|ctra\\.?)\\s+(del?\\s+)?" + reEsc(norm(muni)) + "\\b", "g");
  return via.test(t) && !new RegExp("\\b" + reEsc(norm(muni)) + "\\b").test(t.replace(via, " "));
};
const GESTION_MUNI = /imbornal|sumidero|limpieza (viaria|de (las )?calles|de imbornales)|plaga de (ratas|roedores|cucarachas|palomas)|desratiz|pavimen|asfaltad|\baceras?\b|\bbaches?\b|alumbrado|farolas|mobiliario urbano|papeleras|contenedores|jardineria|\bpoda\b|parques? infantil/;
const OCIO_ENTRADILLA = /fiestas?\b|festival|\bgala\b|pregon|premio|galardon|concurso|\bpartido (de futbol|de liga|ante|contra)\b|intenso partido|racha|venc(e|iendo)|\bliga\b|temporada|\bclub\b|fotograf|exposicion|concierto|espectaculo|teatro|encuentro|\bforo\b|jornadas?\b|congreso (de|anual|nacional|internacional)\b|\bferia\b|celebra|aniversario|ruta\b|tesoros|mirada|navidad/;
function relleno(n) {
  const tt = norm(n.titulo), c = n.categorias;
  if (BIOGAS.test(tt) && !BIOGAS_NO.test(tt)) return false;
  if (convocaCalle(tt)) return false;
  const solo = ks => c.length && c.every(k => ks.includes(k));
  // Programas, campañas y mensajes por el 25N, el 8M o la igualdad (talleres, actos, «se suma», «teje»…): no son noticia
  if ((DIA_REIVINDICATIVO.test(tt) || /\bigualdad\b/.test(tt)) && !A_LA_CALLE.test(tt) && !DELITO_TT.test(tt) && !INCIDENTE_CALLE.test(tt)) return true;
  // Recuerdos y esquelas («En memoria de…»): no son noticia aunque el apellido coincida con el de un dirigente
  if (/^(en memoria|in memoriam|recordando a|adios a)\b/.test(tt) && !/concentracion|manifestacion|homenaje (a|de) (las )?victimas/.test(tt)) return true;
  // Campañas de sensibilización de ayuntamientos e instituciones (25N, 8M, prevención…): no son convocatorias ni campaña electoral
  if (/campana (de )?(sensibilizacion|concienciacion|prevencion|informativa)|(nos sumamos|se suma|se suman) a la campana|campana\b.{0,40}\b(25n|8m)\b/.test(tt + " " + norm(n.resumen || "")) && !CONFLICTO.test(tt)) return true;
  // Micología, trufa, piña, resina, vendimia: agronomía sin conflicto (sí entran robos, furtivos, sanciones, intoxicaciones o protestas)
  if (/trufa|micolog|\bsetas\b|hongos|\bpina\b|pinonero|resina|resinero|vendimia|enolog/.test(tt) && solo(["medioambiente", "politica", "autoridades"]) && !/robo|roban|furtiv|sancion|detenid|denuncia|intoxic|protesta|incendio|plaga|polemica/.test(tt)) return true;
  // Anécdotas con un dirigente (poesías, sueños cumplidos, selfies) sin visita ni acto: no son una visita
  // (si hay mitin, acto de campaña o bronca —abucheos, gritos, increpan— sí entra)
  if (/sueno cumplido|emotiv|poesia|poema|dedicatoria|selfie|anecdota|autografo/.test(tt) && solo(["autoridades", "politica"]) && !VISITA.test(tt)
    && !ELECTORAL_ACTO.test(tt) && !/abronc|abuche|increp|insult|pitad|grit|protest|tension|incidente|bronca|vitore/.test(tt)) return true;
  // Privatizar o adjudicar el servicio del agua de un pueblo: posible conflicto vecinal, entra
  if (c.includes("medioambiente") && /privatiz|\bagua\b|abastecimiento|depuracion/.test(tt) && /privatiz|adjudica|concesion|gestion (integral )?del/.test(tt)) return false;
  // En campaña: candidatos, dirigentes y actos electorales en la provincia entran (no las estadísticas)
  // (las municipales de 2027 no son esta campaña: «el alcalde niega que las elecciones de 2027 influyan en los presupuestos»)
  if (EN_CAMPANA() && c.includes("politica") && (ELECTORAL_ACTO.test(tt) || DIRIGENTES.test(tt)) && !(ESTADISTICA_ELECTORAL.test(tt) && !/\((pp|psoe|vox|sumar|podemos|iu|upl|se)\)/.test(tt) && !DIRIGENTES.test(tt)) && !/elecciones (municipales )?(de |del )?2027|municipales de 2027/.test(tt)) return false;
  if (CONCRETO(n.municipio) && c.includes("politica") && tt.includes(" en " + norm(n.municipio)) && /\b(psoe|pp|vox|iu|podemos|sumar|upl|socialistas|populares|candidat\w*|diputad[oa]s?|senador\w*|mitin)\b/.test(tt)) return false; // campaña: actos de partidos en un pueblo
  // Notas de prensa de partidos y sindicatos: solo movilizaciones, visitas, actos con fecha o de un pueblo
  if (soloOrganizacion(n.medios || []) && !/huelga|concentracion|manifestacion|moviliz|protesta|paros|asamblea|mitin|visita|acto (de|en|con)|campana electoral|caravana|encierro|tractorada|recogida de firmas|cierre de campana/.test(tt)
    && !(CONCRETO(n.municipio) && tt.includes(" en " + norm(n.municipio)))) return true; // en campaña: actos de partidos en un pueblo sí
  // Trámites administrativos (compras, subvenciones, contratos, empleo público): no son noticias para la unidad
  if (/^(adquisicion|suministro|licitacion|contrato|contratacion|subvencion|ayudas?|bases|convocatoria de (plazas|empleo|bolsa|ayudas|subvenciones)|bolsa de empleo|oferta de empleo|obras de|proyecto de obras|aprobacion (inicial|definitiva)|exposicion publica|padron|tasas|impuesto|calendario fiscal)/.test(tt) && !c.some(k => ["policial", "social"].includes(k) && !soloAyto(n.medios || []))) return true;
  if (/\blicita\b|licitacion|adjudica|contrato de|pliego/.test(tt) && solo(["politica", "autoridades", "emergencias", "medioambiente"])) return true;
  // Estadísticas y datos (porcentajes, INE, tasas): no son sucesos ni emergencias
  if (/\d+ ?%|por ciento|estadistic|\bine\b|tasa de|segun (el|los) datos|cada vez (mas|menos)|en lo que va de ano|balance/.test(tt) && !/junta electoral/.test(tt) && solo(["emergencias", "medioambiente", "politica"]) && !/detenid|incendio (en|declarado)|accidente (en|de|mortal)/.test(tt)) return true;
  // Periodismo de servicio (consejos, guías, precios): no son noticias para la unidad salvo sucesos o movilizaciones
  if (/^(ventajas|consejos|claves|trucos|como (ahorrar|calentar|elegir|hacer|preparar)|cuanto cuesta|el precio de|guia (para|de)|todo lo que|lo que (debes|tienes que)|asi (es|son|se|puedes)|estos son los mejores|que hacer|planes para|recomendaciones)/.test(tt) && !c.some(k => ["policial", "social"].includes(k))) return true;
  // Cultura, moda y divulgación científica sin conflicto (pasarelas, exposiciones, fósiles, estudios): no interesan
  if (/pasarela|desfile de moda|exposicion (de|sobre)|muestra de (arte|pintura|fotografia)|\bfosil|paleontolog|yacimiento|investigadores|estudio cientifico|un estudio (de|revela|confirma)|confirman? un cambio climatico/.test(tt) && !n.politizado && !/protesta|reclam|denunc|critic|rechaz|firmas|concentracion|manifest|polemica|expolio|robo|detenid/.test(tt)) return true;
  // Gestión ordinaria de la capital (ordenanzas, ZBE, ORA, aparcamientos, presupuestos, urbanismo) sin polémica: no es de la unidad
  if (n.municipio === "Segovia" && /ordenanza|\bzbe\b|bajas emisiones|\bora\b|aparcamiento|presupuesto|licencia|urbanis|\bpgou\b/.test(tt) && !/protesta|polemica|critic|rechaz|denunc|concentracion|manifest|firmas|recurso|tension|bronc|oposicion/.test(tt)) return true;
  // Formación, simulacros y medios de emergencias (cursos de bomberos, simulacros, vehículos nuevos): no son sucesos
  if (/simulacro|\bcurso\b|formacion|jornadas? (de formacion|tecnicas?|formativas?)|perfeccion|practicas|entrenamiento|maniobras|ejercicios? (de|practico)|nuevos? (camion|vehiculo|parque|autobomba)|adquiere|reciben? (formacion|un nuevo)/.test(tt) && solo(["emergencias", "politica", "autoridades", "medioambiente"])) return true;
  // Cementerios y Todos los Santos (cifras de enterramientos, flores, horarios): no interesan salvo robos o profanaciones
  if (/cementerio|difuntos|todos los santos|tanatorio|enterramientos|sepelios/.test(tt) && solo(["emergencias", "politica", "social"]) && !/accidente|incendio|robo|roban|profan|vandal|pintadas|destroz|agresion|protesta|polemica/.test(tt)) return true;
  // Proyectos que suelen generar rechazo (biogás, macrogranjas, solares, canteras, vertederos, alta tensión): solo con conflicto, no los trámites
  if (/biog|biomet|macrogranja|granja porcina|planta solar|fotovoltaic|parque (solar|eolico)|cantera|vertedero|alta tension|digestion anaerobia|biomasa|red de calor/.test(tt) && solo(["medioambiente", "politica", "autoridades"]) && !CONFLICTO.test(tt) && !/stop |crispa|tension|enfrent|movili|firmas|critic|preocupa|inquiet|malestar|olores|salida al problema|problema|dudas|recela|teme|limita|moratoria|prohib|suspend|distancia minima|alegacion|recurso/.test(tt + " " + norm(n.resumen || ""))
    && !(/biog|biomet|macrogranja|granja porcina|digestion/.test(tt) && /aprueba|autoriza|luz verde|impacto ambiental|deniega|rechaza/.test(tt))) return true;
  // Recogidas de firmas por asuntos culturales (entradas de teatro, festivales): sin más conflicto, no interesan
  if (/firmas|queja|protesta/.test(tt) && /teatro|entradas|muestra|festival|concierto|cine\b/.test(tt) && !/agresion|detenid|polemica politica|cierre|despid|huelga/.test(tt)) return true;
  // Actos institucionales de apoyo a la Guardia Civil (Pilar, homenajes, placas): no son información policial
  if (/guardia civil|benemerita|policias? (local|locales|nacional)|agentes/.test(tt) && /apoyo|carino|homenaje|patrona|recibiran?|reconocimiento|\bpilar\b|placas?\b|condecora|medallas?|aniversario/.test(tt) && !/detenid|herid|agresion|operacion|desarticula|incaut|muere|fallec/.test(tt)) return true;
  // Webs de ayuntamientos: los plenos ordinarios no aportan (los extraordinarios sí: mociones, dimisiones...)
  if (soloAyto(n.medios || []) && c.includes("politica") && solo(["politica", "eventos"]) && !/mocion de censura|dimision|dimite|toma de posesion|cese/.test(tt + " " + norm(n.resumen || ""))) return true;
  // Gestión municipal ordinaria (limpieza, plagas, pavimento, alumbrado...): fuera aunque la oposición critique,
  // salvo vecinos movilizados, sucesos o detenidos
  if (n.municipio !== "General" && GESTION_MUNI.test(tt) && !/protesta|concentracion|manifest|firmas|vecin|incendio|herid|accidente|detenid|agresion|robo|vandal/.test(tt)) return true;
  // Pueblos: si el tema solo salió de la entradilla y el titular es de ocio, premios, fiestas, deporte o eventos, no interesa
  if (n.porTexto && !n.analisis?.cats?.length && OCIO_ENTRADILLA.test(tt)) return true;
  // Capital: el tema tiene que estar en el titular (o confirmado en el texto completo), no en palabras sueltas del resumen
  if (n.municipio === "Segovia" && n.porTexto && !n.analisis?.cats?.length) return true;
  // 1) Gestión municipal de la capital sin conflicto (contratos, ordenanzas, urbanismo...)
  if (n.municipio === "Segovia" && solo(["politica", "eventos"]) && !POL_CONFLICTO.test(tt)) return true;
  // 3) Estadísticas y trámites electorales (sí quedan candidaturas, mítines y visitas)
  if (ESTADISTICA_ELECTORAL.test(tt) && !/candidat|mitin|visita|campana|\blistas? (electoral|del|de la|de los)|\((pp|psoe|vox|sumar|podemos|iu|upl|se)\)/.test(tt) && !DIRIGENTES.test(tt) && solo(["politica", "social", "autoridades"])) return true;
  // 2) Avisos preventivos de tráfico y emergencias (sí quedan los sucesos reales)
  if ((c.includes("emergencias") || c.includes("medioambiente")) && solo(["emergencias", "politica", "autoridades", "medioambiente"]) && PREVENTIVO_EMERG.test(tt) && !INCIDENTE.test(tt)) return true;
  return false;
}
const conPueblo = (m, pueblo) => pueblo && !CONCRETO(m) && m !== "Segovia" ? pueblo : m;
const CONCRETO = m => m && !["Segovia", "Provincia", "General"].includes(m);
// Dos titulares son la misma noticia si se parecen mucho, o si son del mismo pueblo,
// de días cercanos y comparten al menos 2 palabras significativas (además del nombre del pueblo).
// Un titular que trae un cambio (se suspende, hay un detenido, fallece...) no se junta con el anterior: es otra noticia
const DESARROLLO = /pon\w+ fin|\bfin (de|a) la huelga|acaba la huelga|preacuerdo|firma\w* (el|un) (acuerdo|convenio)|suspend|desconvoc|aplaz|cancel|detenid|detien|retien|retenid|fallec|muere|murio|acuerdo|levanta|finaliza|termina|desalojad|condena|absuel/;
// Si comparten el enlace de un artículo, son la misma noticia sin duda
const comparteUrl = (a, b) => (a.medios || []).some(m => (b.medios || []).some(x => x.url === m.url));
// Nombres propios de un titular (en mayúscula y no al principio), sin lugares ni instituciones
const NO_PROPIOS = new Set(["segovia", "junta", "diputacion", "ayuntamiento", "gobierno", "guardia", "civil", "policia", "nacional", "local", "congreso", "senado", "madrid", "castilla", "espana", "estado", "plataforma", "ciudadana", "sanidad", "educacion", "centro", "penitenciario", "partido", "popular", "socialista", "fiscalia", "audiencia", "provincial", "mester"]);
const propios = s => new Set((s.match(/(?<=(?:^|\s)(?!(?:de|del|en|el|la|los|las|al|por|y|e|o|con|san|santa)\s)[a-záéíóúñü]+\s)[A-ZÁÉÍÓÚÑ][a-záéíóúñü]{4,}/g) || []).map(norm).filter(w => !NO_PROPIOS.has(w) && !MUNICIPIOS.some(m => norm(m).split(" ").includes(w))));
// Municipios para reconocerlos en las direcciones de las noticias (en minúsculas y sin tildes)
const MUNI_SLUG = [].concat(MUNICIPIOS).join("|").split("|").map(m => m.trim()).filter(m => m && norm(m).length >= 4)
  .map(m => [ALIAS[m] || m, (AMBIGUOS.has(m) ? "en " : "") + norm(m).replace(/[^a-z0-9]+/g, " ").trim()]).concat(Object.entries(ALIAS).map(([k, v]) => [v, norm(k).replace(/[^a-z0-9]+/g, " ").trim()]));
const TEMA_TK = ["marih", "cocai", "hachi", "droga", "estup", "incen", "accid", "atrop", "robo", "hurto", "deten", "agres", "apuña", "apuna", "muert", "falle", "intox", "okupa", "estaf", "biog", "silic", "pinta"];
const DIRIGENTES = /\b(buxade|abascal|feijoo|manueco|almeida|montserrat|tellado|gamarra|(?<!navares de )ayuso(?! (de|del) )|puente|pedro sanchez|yolanda diaz|belarra|irene montero|pollan|carriedo|tudanca|igea)\b/;
const SUCESO_TK = new Set(["accid", "herid", "incen", "atrop", "falle", "muert", "colis", "alcan", "choqu", "vuelc", "sinie", "rescu"]);
// Nombre de la operación policial («operación 'Pastañuelos'»): la misma operación es la misma noticia aunque nombre pueblos distintos
const opDe = s => { const m = norm(String(s || "")).match(/\b(?:operacion|investigacion)\s+['‘’"«]?([a-z][a-z0-9]{3,})/); return m && !/^(policial|antidroga|conjunta|abierta|contra|para|que|del|de|en|la|el|por|sobre)$/.test(m[1]) ? m[1] : null; };
// Anuncio previo («participará mañana», «estará el jueves»…) frente a la crónica del acto: de días distintos, noticias distintas
const ANUNCIO = /\bmanana\b|participara|estara (en|manana|el|este)|visitara|acudira|llegara|protagonizara|cerrara (la )?campana|abrira (la )?campana|\bpasado manana\b/;
const anuncioVsCronica = (a, b) => a.titulo && b.titulo && a.dia !== b.dia && ANUNCIO.test(norm(a.titulo)) !== ANUNCIO.test(norm(b.titulo));
const TK_POLI_GEN = new Set(["deten", "robo", "presu", "autor", "guard", "civil", "polic", "nacio", "local", "agent", "inves", "banda", "delit", "perso", "hombr", "mujer", "joven", "vecin", "opera", "dos", "tres", "cuatr", "cinco", "seis", "varia", "vario", "euros", "provi"]);
function mismaNoticia(a, b) {
  if (a.op && a.op === b.op && Math.abs(new Date(a.dia) - new Date(b.dia)) <= 3 * 864e5) return true;
  // La misma persona de visita o en un acto el mismo día (o al siguiente): es la misma noticia aunque la nombren distinto
  if (a.titulo && b.titulo && Math.abs(new Date(a.dia) - new Date(b.dia)) <= 864e5) {
    const pa = personas(a.titulo), pb = personas(b.titulo);
    if (pa.some(x => pb.includes(x)) && !anuncioVsCronica(a, b) && VISITA.test(norm(a.titulo)) && VISITA.test(norm(b.titulo)) && !(CONCRETO(a.municipio) && CONCRETO(b.municipio) && a.municipio !== b.municipio)) return true;
  }
  // «Esclarecidos cuatro robos…» contado con pueblos distintos por cada medio: la misma operación
  if (a.titulo && b.titulo && Math.abs(new Date(a.dia) - new Date(b.dia)) <= 864e5) {
    const ea = norm(a.titulo).match(/esclarec\w*\s+(\w+)\s+(robos|hurtos|delitos|estafas)/), eb = norm(b.titulo).match(/esclarec\w*\s+(\w+)\s+(robos|hurtos|delitos|estafas)/);
    if (ea && eb && ea[1] === eb[1] && ea[2] === eb[2]) return true;
  }
  // Noticias de pueblos distintos nunca son la misma (p. ej. "Pleno extraordinario" en dos ayuntamientos)
  if (CONCRETO(a.municipio) && CONCRETO(b.municipio) && a.municipio !== b.municipio) return false;
  // El mismo apuñalamiento, el mismo día y en el mismo sitio («herido por arma blanca» / «apuñalan a un hombre»)
  if (a.titulo && b.titulo && a.dia === b.dia && a.municipio === b.municipio && [a, b].every(x => /arma blanca|apunal|punalada|navajazo|acuchill/.test(norm(x.titulo)) && !/prision|condena|juicio|juzga|absuel|piden/.test(norm(x.titulo)))) return true;
  // El mismo accidente mortal: los dos titulares nombran el mismo pueblo, con un día de diferencia como mucho
  // («entre Mozoncillo y Aldea Real» y «en Mozoncillo» acababan en tarjetas distintas)
  if (a.titulo && b.titulo && Math.abs(new Date(a.dia) - new Date(b.dia)) <= 864e5) {
    const na = norm(a.titulo), nb = norm(b.titulo), mortal = /\bmuer\w*|\bmurio|fallec|mortal/, trafico = /accidente|volc|vuelco|vueltas de campana|colision|choque|salida de via|salirse .{0,25}\b(via|calzada|carretera)\b|turismo|\bcoche\b|vehiculo/;
    const pueblo = [a.municipio, b.municipio].find(m => CONCRETO(m) && na.includes(norm(m)) && nb.includes(norm(m)));
    if (pueblo && mortal.test(na) && mortal.test(nb) && trafico.test(na) && trafico.test(nb)) return true;
  }
  // Sucesos (accidentes, heridos, incendios...): son muy parecidos entre sí ("cuatro heridos en una colisión"),
  // así que si uno tiene pueblo concreto y el otro no es ese mismo pueblo, son sucesos distintos
  if (a.municipio !== b.municipio && (CONCRETO(a.municipio) || CONCRETO(b.municipio)) && [...a.tk, ...b.tk].some(w => SUCESO_TK.has(w))) return false;
  let comunes = 0; for (const w of a.tk) if (b.tk.has(w)) comunes++;
  // Dos noticias policiales que solo comparten palabras genéricas («Guardia Civil», «detiene», «personas», «robo») son casos distintos,
  // salvo que sean del mismo pueblo concreto (hurtos en un súper y robos de catalizadores acababan en la misma tarjeta)
  // Si comparten una cifra concreta («24 robos», «6.000 euros») sí pueden ser el mismo caso
  const comunesTk = [...a.tk].filter(w => b.tk.has(w));
  const cifrasTit = x => new Set((String(x.titulo || "").replace(/(\d)\.(\d{3})\b/g, "$1$2").match(/\b\d{2,}\b/g) || []).filter(n => !/^20[2-3]\d$/.test(n)));
  const cifrasB = cifrasTit(b), mismaCifra = [...cifrasTit(a)].some(n => cifrasB.has(n));
  if (!mismaCifra && comunesTk.some(w => w === "deten" || w === "robo") && comunesTk.every(w => TK_POLI_GEN.has(w)) && !(CONCRETO(a.municipio) && a.municipio === b.municipio)) return false;
  // Titulares parecidos, pero de días cercanos: en un conflicto largo (huelga de autobuses) los titulares se parecen
  // durante semanas y lo nuevo no puede acabar dentro de una noticia de hace diez días
  const lejos = Math.abs(new Date(a.dia) - new Date(b.dia)) / 864e5;
  if (parecido(a.tk, b.tk) >= 0.55 && comunes >= 3 && (lejos <= 3 || parecido(a.tk, b.tk) >= 0.85)) return true;
  if (lejos > 6) return false;
  // Mismo incendio o intoxicación el mismo día, aunque un titular hable de desalojos y otro no
  if (Math.abs(new Date(a.dia) - new Date(b.dia)) === 0 && a.tk.has("intox") && b.tk.has("intox") && a.tk.has("incen") && b.tk.has("incen")) return true;
  // El mismo suceso contado el mismo día como detención por un medio y como ingreso en prisión por otro
  // («Detenido por robar el móvil a un menor con un cuchillo» / «A prisión por robar a punta de navaja a un menor su móvil»)
  if (lejos === 0 && a.municipio === b.municipio && comunes >= 3 && [...a.tk].some(w => b.tk.has(w) && TEMA_TK.some(t => w.startsWith(t)))) return true;
  if (a.titulo && b.titulo && DESARROLLO.test(norm(a.titulo)) !== DESARROLLO.test(norm(b.titulo))) return false;
  const dias = Math.abs(new Date(a.dia) - new Date(b.dia)) / 864e5;
  if (CONCRETO(a.municipio) && a.municipio === b.municipio && dias <= 2) {
    const pueblo = tokens(a.municipio);
    let comun = 0; for (const w of a.tk) if (!pueblo.has(w) && b.tk.has(w)) comun++;
    if (comun >= 2) return true;
    if (dias === 0 && [...a.tk].some(w => b.tk.has(w) && TEMA_TK.some(t => w.startsWith(t)))) return true;
  }
  // Mismo nombre propio poco común el mismo día (Olivia, Almeida, el Tejo...): misma noticia
  if (dias === 0 && a.municipio === b.municipio && a.titulo && b.titulo) { const pa = propios(a.titulo), pb = propios(b.titulo); if ([...pa].some(x => pb.has(x))) return true; }
  // El mismo dirigente en el mismo sitio, ese día o el siguiente (mítines y visitas de campaña, nombre al principio del titular)
  if (dias <= 1 && a.municipio === b.municipio && a.titulo && b.titulo && !anuncioVsCronica(a, b)) { const da = norm(a.titulo).match(DIRIGENTES), db = norm(b.titulo).match(DIRIGENTES); if (da && db && da[0] === db[0]) return true; }
  // Temas concretos (cárcel, candidaturas, huelga de autobuses, detenciones) en días seguidos: basta con menos palabras en común
  const fuertes = [...a.tk].filter(w => b.tk.has(w));
  if (dias === 0 && fuertes.includes("carce")) return true;
  // (detenciones en sitios distintos —El Espinar y «la provincia»— son operaciones distintas: hace falta más)
  if (dias <= 1 && fuertes.length >= 2 && fuertes.some(w => ["candi", "autob", "deten", "intox"].includes(w)) && !(fuertes.includes("deten") && a.municipio !== b.municipio && (CONCRETO(a.municipio) || CONCRETO(b.municipio)) && fuertes.length < 4)) return true;
  // Capital o provincia: mismo día y al menos 3 palabras clave en común
  if (!CONCRETO(a.municipio) && !CONCRETO(b.municipio) && dias === 0) {
    let comun = 0; for (const w of a.tk) if (b.tk.has(w)) comun++;
    if (comun >= 3) return true;
    if (comun >= 2 && fuertes.some(w => ["silic", "pinta", "tren"].includes(w))) return true;
  }
  return false;
}
// Nombre único para cada medio ("Tribuna de Segovia." y "Tribuna de Segovia" son el mismo)
const CANON = { segoviaudaz: "SegoviaUdaz", escuellar: "esCuéllar", lavozdeelespinar: "La Voz de El Espinar", tribunadesegovia: "Tribuna de Segovia", eldiadesegovia: "El Día de Segovia",
  eladelantado: "El Adelantado", eladelantadodesegovia: "El Adelantado", elnortedecastilla: "El Norte de Castilla", segoviadirectocom: "Segovia Directo",
  segoviadirecto: "Segovia Directo", cope: "COPE Segovia", copesegovia: "COPE Segovia", cadenaser: "Cadena SER", ondacero: "Onda Cero Segovia",
  diariodecastillayleon: "Diario de Castilla y León", diariodecastillayleonsegovia: "Diario de Castilla y León", europapress: "Europa Press",
  elconfidencialdigital: "El Confidencial Digital", confidencialdigital: "El Confidencial Digital", segovia247: "Segovia 24/7", rtvees: "RTVE", okdiario: "okdiario", okdiariocom: "okdiario", elespanol: "El Español Castilla y León", eldiarioes: "eldiario.es Castilla y León", abc: "ABC Castilla y León", abces: "ABC Castilla y León", "20minutos": "20minutos", "20minutoses": "20minutos", segoviasur: "Segovia Sur", ppsegovia: "PP de Segovia", psoesegovia: "PSOE de Segovia", stecyl: "STECyL", lagranjavalsain: "La Granja-Valsaín", segoviaaldia: "Segovia al día", diariodecastillayleonsegovia2: "Diario de Castilla y León", ondacerosegovia: "Onda Cero Segovia", acueducto2: "Acueducto2", acueducto2com: "Acueducto2" };
const canonMedio = n => CANON[norm(n).replace(/[^a-z0-9]/g, "")] || String(n).replace(/[.\s]+$/, "");
function juntaMedios(destino, origen) {
  for (const m of origen) {
    const nombre = canonMedio(m.nombre);
    if (!destino.some(x => x.url === m.url || canonMedio(x.nombre) === nombre) && destino.length < 5) destino.push({ ...m, nombre });
  }
  const vistos = new Set();
  const unicos = destino.map(x => ({ ...x, nombre: canonMedio(x.nombre) }))
    .filter(x => { const k1 = "n:" + x.nombre, k2 = "u:" + x.url; if (vistos.has(k1) || vistos.has(k2)) return false; vistos.add(k1); vistos.add(k2); return true; });
  destino.splice(0, destino.length, ...unicos);
}
// Cifras que da cada medio (asistentes, heridos, detenidos, fallecidos): si no coinciden, la web lo enseña
const CIFRA_TIPO = [["personas", /personas|asistentes|manifestantes|participantes|vecin[oa]s|trabajador[ae]s|concentrad[oa]s|agricultores|ganaderos|tractores/],
  ["heridos", /herid[oa]s/], ["detenidos", /detenid[oa]s|arrestad[oa]s/], ["fallecidos", /fallecid[oa]s|muert[oa]s|victimas mortales/]];
const NUM_PAL = { dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, doce: 12, quince: 15, veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, cien: 100, doscientas: 200, doscientos: 200, trescientas: 300, trescientos: 300, quinientas: 500, quinientos: 500 };
function cifrasDe(medio, texto) {
  const t = norm(texto).replace(/(\d)\.(\d{3})\b/g, "$1$2");
  const out = [];
  const re = /\b(\d{1,6}|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|doce|quince|veinte|treinta|cuarenta|cincuenta|cien|doscient[oa]s|trescient[oa]s|quinient[oa]s)( mil)? ([a-z]+(?: [a-z]+)?)/g;
  let m;
  while ((m = re.exec(t))) {
    let v = /^\d/.test(m[1]) ? +m[1] : NUM_PAL[m[1]]; if (!v) continue;
    if (m[2]) v *= 1000;
    const tipo = CIFRA_TIPO.find(([, r]) => r.test(m[3].split(" ")[0]) || r.test(m[3]));
    if (tipo && v < 200000) out.push({ medio: canonMedio(medio), k: tipo[0], v });
  }
  return out;
}
// Solo se guardan las cifras en las que dos medios distintos no coinciden (una diferencia de al menos un 25 %)
function cifrasDistintas(lista) {
  const out = [];
  for (const [k] of CIFRA_TIPO) {
    const porMedio = new Map(); for (const c of lista || []) if (c.k === k && !porMedio.has(c.medio)) porMedio.set(c.medio, c.v);
    const vals = [...porMedio.values()];
    if (porMedio.size >= 2 && Math.max(...vals) >= 1.25 * Math.min(...vals)) out.push({ k, valores: [...porMedio].map(([medio, v]) => ({ medio, v })).sort((a, b) => b.v - a.v).slice(0, 4) });
  }
  return out;
}
// Páginas automáticas o de relleno que no son noticias
// Artículos de opinión, cartas y blogs: no son noticias
const OPINION = /\/(opinion|opiniones|tribuna|blogs?|cartas?-al-director|cartas-de-los-lectores|columnistas?|firmas)\//;
const BASURA = /^(las |la |el )?(fotos|fotografias|imagenes|galeria|video|videos)\b(?! (de (satelite|seguridad|vigilancia)|muestran?|captan?|graban?|revelan?|demuestran?|desmienten?|del (atraco|robo|accidente|incendio|agresor|detenido)))|galeria de fotos|fotogaleria|en imagenes|\b\d{1,2}x\d{2}\b|desde las \d{1,2}[:.]\d{2} hasta las|\bocotal\b|nicaragua|managua|esteli\b|somoto|jalapa|jinotega|madriz|quilali|dipilto|mozonte|el jicaro|wiwili|resultados (de las )?elecciones (generales|municipales|autonomicas|europeas)( de)? \d{4}|^(resultados (de las )?elecciones|resultados electorales|el tiempo en|calidad del aire|prevision (del tiempo|meteorologica)|horoscopo|loteria|resultados? (de la )?(loteria|bonoloto|primitiva|euromillones)|esquelas?|farmacias de guardia|cartelera)/;
const NO_ESPANA = /nicaragua|managua|stereo|\bla prensa\b|el nuevo diario|100% noticias|la jornada|el salvador|mexico|argentina|colombia|chile|peru|venezuela|tlaxcala|puebla|uruguay|ecuador|bolivia|paraguay|guatemala|honduras|panama|costa rica|cuba|dominicana|miami/;
function parecido(a, b) {
  let comun = 0; for (const w of a) if (b.has(w)) comun++;
  return comun / Math.min(a.size, b.size || 1);
}

/* ------------------------------------------------------------------ */
/* Lectura del cuerpo de la noticia                                    */
/* ------------------------------------------------------------------ */
const ultimaImg = new Map(); // foto principal (og:image) de cada artículo leído
// El Norte de Castilla marca todos sus artículos como no gratuitos (muro con unas pocas lecturas gratis al mes)
const DE_PAGO = /elnortedecastilla\.es/;
const esPago = u => DE_PAGO.test(u) || ultimaPago.get(u) === true;
const ultimaFecha = new Map(); // fecha de publicación que declara el propio artículo
const ultimaPago = new Map(); // artículos que el propio medio marca como de pago (schema.org isAccessibleForFree=false)
async function leeArticulo(url) {
  try {
    const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", "Accept": "text/html" }, signal: AbortSignal.timeout(10000), redirect: "follow" });
    if (!r.ok) return "";
    let html = (await r.text()).slice(0, 600000);
    const og = (html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)/i) || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image/i) || [])[1];
    ultimaImg.set(url, limpiaImg(og));
    const fp = (html.match(/<meta[^>]+(?:property|name|itemprop)=["'](?:article:published_time|datePublished|date|pubdate|DC\.date\.issued)["'][^>]+content=["']([^"']+)/i) || html.match(/"datePublished"\s*:\s*"([^"]+)"/) || html.match(/<time[^>]+datetime=["']([^"']+)/i) || [])[1];
    if (fp && !isNaN(new Date(fp))) ultimaFecha.set(url, new Date(fp));
    if (/"isAccessibleForFree"\s*:\s*"?(false|False)/.test(html) || /<meta[^>]+(name|property)=["'](article:)?content_tier["'][^>]+content=["'](locked|metered|premium)/i.test(html)) ultimaPago.set(url, true);
    // 1º el texto que el propio periódico declara como cuerpo de la noticia (schema.org "articleBody"), si existe
    const ab = [...html.matchAll(/"articleBody"\s*:\s*"((?:[^"\\]|\\.){200,})"/g)].map(m => { try { return JSON.parse('"' + m[1] + '"'); } catch { return ""; } }).sort((x, y) => y.length - x.length)[0];
    if (ab && ab.length > 300) return limpia(ab).slice(0, 8000);
    const art = html.match(/<article[\s\S]*?<\/article>/i); if (art && art[0].length > 1500) html = art[0];
    const ps = [...html.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map(m => limpia(m[1])).filter(p => p.length > 60 && !/cookies|suscri|newsletter|todos los derechos|publicidad|comparte|whatsapp|telegram|iniciar sesi[oó]n|men[uú] buscador|aviso legal|pol[ií]tica de privacidad/i.test(p) && (p.match(/\b(Ávila|Burgos|León|Palencia|Salamanca|Soria|Valladolid|Zamora)\b/g) || []).length < 4);
    return ps.join(" ").slice(0, 8000);
  } catch { return ""; }
}
// Indicios fuertes en el cuerpo (hacen falta al menos 2 menciones para contar)
const FUERTE = {
  policial: /yihadis|radicalizad|terroris|sabotaje|robo de cobre|cable de cobre|\bdron(es)? (sobre|en) (la |el )?(prision|carcel|centro penitenciario)|sobrevuel\w* (con )?(un )?dron|ha(n)? (sido )?detenid|detenid[oa]s? (a|al|por|como|en|tras)|detencion de|guardia civil (ha )?(investiga|detiene|detuvo|esclarece|desarticula|busca)|agresion|apunal|reyerta|okupa|banda (latina|juvenil|organizada|criminal)|delito de odio|robo con (fuerza|violencia)|violencia de genero|atestado/g,
  social: /\bere\b|despidos|cierre de la (fabrica|planta)|antitaurin|animalista|carteles electorales|concentracion|manifestacion|huelga|tractorada|protesta|movilizacion|recogida de firmas|plataforma (vecinal|ciudadana|contra|en defensa|de afectados)|cacerolada|pintadas|neonazi|\bultras\b|ultraderech|ultraizquierd|extrema (derecha|izquierda)|antifascista|inmigra|migrantes|centro de acogida|desalojo|abuche|escrache|crispacion|enfrentamiento|alegaciones|se oponen|rechazo vecinal/g,
  politica: /desinformacion|propaganda|prorrus|kremlin|injerencia|espionaje|manipula|ciberataque/g,
  autoridades: /visita (del|de la) (ministr|president|consejer|delegad|subdelegad|secretari)|visitara|mitin|acto electoral|campana electoral|acto de campana/g,
  medioambiente: /embalse|pantano|\bvertidos?\b|contamina|purines|macrogranja|biogas|biometano|planta (solar|fotovoltaica|de biogas)|parque (solar|eolico)|fotovoltaic|cantera|mineria|vertedero|incendio forestal|impacto ambiental|evaluacion ambiental|tala de|sequia|depuradora|linea de alta tension/g,
};
const CONVOCA_CUERPO = /convoca(n|do|da|dos|das)?\b|se concentrar(a|an)|se manifestar(a|an)|tendra lugar|visitara|mitin|huelga (el|los|indefinida)|tractorada|marcha (que|hasta)|partira|recorrera/;
function analizaCuerpo(titulo, cuerpo, publicada) {
  if (!cuerpo || cuerpo.length < 200) return { vacio: true, v: 5 };
  const t = norm(cuerpo.slice(0, 5000));
  const cats = [], pistas = [];
  for (const [k, re] of Object.entries(FUERTE)) {
    const m = [...t.matchAll(re)];
    if (m.length >= 2) { cats.push(k); pistas.push(m[0].index); }
  }
  // Frase que explica por qué interesa
  const frases = cuerpo.slice(0, 5000).split(/(?<=[.!?])\s+/);
  let extracto = "";
  if (cats.length) {
    const re = new RegExp(cats.map(k => FUERTE[k].source).join("|"));
    extracto = frases.find(f => f.length <= 350 && !FRASE_BASURA.test(f) && re.test(norm(f)) && !norm(titulo).includes(norm(f).slice(0, 40))) || "";
  }
  // Convocatoria con fecha en el cuerpo
  let evento = null;
  for (const f of frases) {
    const nf = norm(f);
    if (!CONVOCA_CUERPO.test(nf)) continue;
    const e = eventoDe(f, "", publicada, ["social"]);
    if (e.fecha_evento && e.convocatoria) { evento = { fecha_evento: e.fecha_evento, ...(e.hora_evento ? { hora_evento: e.hora_evento } : {}), frase: recorta(f, 240) }; break; }
  }
  const muni = municipioDe(cuerpo.slice(0, 1500));
  // Dónde ocurre, según el texto (para titulares que no nombran ningún sitio)
  // Dónde ocurre: solo cuenta si Segovia o un pueblo aparecen en la entradilla (no una mención de pasada más abajo)
  let lugar = municipioDe(cuerpo.slice(0, 700));
  if (!(CONCRETO(lugar) || lugar === "Segovia")) lugar = "";
  return { v: 5, cats, extracto: extracto ? recorta(extracto, 240) : "", evento, pueblo: CONCRETO(muni) ? muni : "", lugar: lugar !== "General" ? lugar : "" };
}
// Lo que se guarda con la noticia (sin campos vacíos)
// Restos de menú o de código de la web que a veces se cuelan en el texto (no se enseñan como extracto)
// Titular de ámbito regional o nacional: el pueblo que salga en el texto no lo convierte en noticia de ese pueblo
const REGIONAL_TIT = /\b(en|de) (castilla y leon|cyl|espana|toda la comunidad)\s*$|\ben (castilla y leon|cyl|espana)\b(?!.{0,40}segovia)/;
const regionalTit = t => REGIONAL_TIT.test(norm(t)) && !MENCIONA_SEGOVIA.test(norm(t));
// Palabras que comparten casi todas las noticias policiales («detenidos… robo…»): no bastan para decir que dos enlaces son lo mismo
const TK_SUCESO_GEN = new Set(["deten", "robo", "presu", "autor", "guard", "civil", "polic", "agent", "inves", "banda", "delit"]);
const TK_GENERICO = new Set(["segov", "casti", "leon", "provi", "guard", "civil", "junta", "ayunt", "notic"]);
const FRASE_BASURA = /[{}\[\]]|":|\buk-|[UÚuú]ltimas [Nn]oticias|[Hh]emeroteca|[Ss]uscr[ií]bete|Inicio Opini[oó]n/;
function limpiaAnalisis(a) {
  if (!a || a.vacio) return null;
  const o = {};
  if (a.cats?.length) o.cats = a.cats;
  if (a.extracto && !FRASE_BASURA.test(a.extracto)) o.extracto = a.extracto;
  if (a.evento) o.evento = a.evento;
  if (a.pueblo) o.pueblo = a.pueblo;
  if (a.lugar) o.lugar = a.lugar;
  if (a.v) o.v = a.v;
  return Object.keys(o).length ? o : null;
}
// Titulares de ocio, cultura, turismo o formación: aunque el texto mencione algo (una exposición contra la violencia,
// patrimonio...), no son noticias de interés
const OCIO_TIT = /cine ?club|club de lectura|cinefor|tertulia|coloquio|encuentros? (mensual|literari)|picoteo|merienda|chocolatada|\bcata\b|degustacion|agenda (de ocio|cultural|del fin de semana|de actividades)|fin de semana|que hacer|\bocio\b|cursos? (gratuito|de formacion|online)|\btalleres\b|jornadas? (abiertas|gastronomica)|feria (de|del) turismo|\bintur\b|\bfitur\b|gastronomi|concierto|exposicion|festival|teatro|ruta (turistica|gastronomica)|programacion|actividades (para|de) (ninos|mayores|verano|navidad)/;
function conCuerpo(c, a, municipio, titulo = "") {
  if (c.descartar || !a?.cats?.length) return c;
  const soloTexto = !c.categorias.length; // el titular no traía ningún tema de interés
  if (soloTexto && OCIO_TIT.test(norm(titulo))) return c;
  const categorias = soloTexto ? [...new Set(a.cats)].slice(0, 3) : c.categorias; // con tema en el titular, manda el titular
  let relevancia = c.relevancia === "baja" ? "media" : c.relevancia;
  // El cuerpo solo sube a importante si la frase clave es grave, no es un acto de recuerdo y el titular ya era de interés
  // (si el tema salió solo de la entradilla, como «amenazada» en un reportaje, el titular no era de interés)
  if (!soloTexto && !c.porTexto && !c.noAlta && a.extracto && ALTA.test(norm(a.extracto)) && !NO_ALTA.test(norm(a.extracto))) relevancia = "alta";
  if (municipio === "Segovia" && relevancia === "alta" && !c.politizado && !altaEnCapital(norm(titulo), categorias)) relevancia = "media";
  relevancia = rebajaDiaSenalado(norm(titulo), relevancia);
  return { categorias, relevancia, porTexto: false, noAlta: c.noAlta, politizado: c.politizado };
}
function eventoConCuerpo(titulo, resumen, publicada, categorias, a) {
  const e = eventoDe(titulo, resumen, publicada, categorias);
  if (e.fecha_evento || !a?.evento) return e;
  if (!EVENTO.test(norm(String(titulo || "") + " " + String(resumen || ""))) && !/convoca|concentra|manifesta|huelga|protesta|acto|mitin|visita|reunion|pleno|asamblea|jornada|marcha|servicios minimos|paro|cierre/.test(norm(String(titulo || "") + " " + String(resumen || "")))) return e;
  // La frase guardada se vuelve a comprobar con las reglas de hoy (p. ej. día de la semana que no cuadra)
  if (a.evento.frase && !eventoDe(a.evento.frase, "", publicada, ["social"]).fecha_evento) return e;
  return { fecha_evento: a.evento.fecha_evento, ...(a.evento.hora_evento ? { hora_evento: a.evento.hora_evento } : {}), convocatoria: true };
}

/* ------------------------------------------------------------------ */
/* Periódicos: todas las noticias de los tres principales (sin deporte ni opinión) */
/* ------------------------------------------------------------------ */
const PERIODICOS = [
  { nombre: "El Adelantado", urls: ["https://www.eladelantado.com/feed/"] },
  { nombre: "El Norte de Castilla", urls: ["https://www.elnortedecastilla.es/rss/2.0/?section=segovia"] },
  { nombre: "El Día de Segovia", urls: ["http://www.eldiasegovia.es/RSS/DSGlocal.xml", "http://www.eldiasegovia.es/rss/DSGProvincia.xml"] },
  { nombre: "Tribuna de Segovia", urls: ["https://www.tribunasegovia.com/rss.xml"], soloSiMenciona: true },
  { nombre: "Segovia Directo", urls: ["https://segoviadirecto.com/coverrss"] },
  { nombre: "Segovia 24/7", urls: ["http://segovia247.es/coverrss"] },
  { nombre: "Diario de Castilla y León", urls: ["https://www.diariodecastillayleon.es/rss/segovia.xml"] },
  { nombre: "Acueducto2", urls: ["https://www.acueducto2.com/feed/"] },
  { nombre: "SegoviaUdaz", urls: ["https://segoviaudaz.es/feed/"] },
  { nombre: "esCuéllar", urls: ["https://escuellar.es/feed/"], respaldo: RESPALDO_GOOGLE("escuellar.es") },
  { nombre: "La Voz de El Espinar", urls: ["https://lavozdeelespinar.es/feed/"] },
  { nombre: "El Nordeste de Segovia", urls: ["https://www.elnordestedesegovia.es/noticias?format=feed&type=rss"] },
  { nombre: "COPE Segovia", urls: ["https://www.cope.es/rss/emisoras/castilla-y-leon/segovia-provincia/segovia.xml"], soloSiMenciona: true }, // mete mucha noticia nacional
  { nombre: "Onda Cero Segovia", urls: ["https://www.ondacero.es/rss/8521.xml"] },
  // Partidos, sindicatos y organizaciones: todo lo que publican, aunque no sea noticia de interés
  { nombre: "PP de Segovia", urls: ["https://ppsegovia.com/feed/"] },
  { nombre: "PSOE de Segovia", urls: ["https://www.psoesegovia.es/feed/", "https://bsky.app/profile/psoesegovia.bsky.social/rss"] },
  { nombre: "IU Segovia", urls: ["https://iusegovia.es/sg/feed/"] },
  { nombre: "ASAJA Castilla y León", urls: ["https://www.asajacyl.com/feed"], soloSiMenciona: true },
  { nombre: "UGT Castilla y León", urls: ["https://ugtcyl.es/web/feed"], soloSiMenciona: true },
];
const SALIDA_PERIODICOS = new URL("../public/periodicos.json", import.meta.url);
// Avisos de programas de radio ("08:24H | 05 NOVIEMBRE 2026 | HERRERA EN COPE", "Con X desde las 19:20 hasta las 19:40")
const PROGRAMA_RADIO = t => /\b\d{1,2}x\d{2}\b/i.test(t) || /^\d{1,2}[:.]\d{2} ?h\b.*\|/i.test(t) || /desde las \d{1,2}[:.]\d{2} hasta las/i.test(t);
const NO_PERIODICO = /\/(deportes?|opinion|opiniones|tribuna|blogs?|cartas?-al-director|esquelas|obituarios|horoscopo)\//;
async function periodicos(ahora) {
  let previo = { noticias: [] };
  try { previo = JSON.parse(await readFile(SALIDA_PERIODICOS, "utf8")); } catch {}
  const SOLO_MENC = new Set(PERIODICOS.filter(p => p.soloSiMenciona).map(p => p.nombre));
  const porUrl = new Map((previo.noticias || []).filter(n => !PROGRAMA_RADIO(n.titulo || "") && !(SOLO_MENC.has(n.medio) && !MENCIONA_SEGOVIA.test(norm((n.titulo || "") + " " + (n.resumen || ""))))).map(n => [n.url, n]));
  const estado = [], diag = []; let sinFechaLeidas = 0;
  const viejas = new Set(previo.viejas || []); // artículos sin fecha en el RSS que resultaron antiguos: no se vuelven a abrir
  const yaLeidos = new Set([...(previo.leidos || []), ...(previo.noticias || []).map(n => n.medio)]);
  for (const p of PERIODICOS) {
    let n = 0, ok = false;
    for (const url of [...p.urls, ...(p.respaldo ? [p.respaldo] : [])]) {
      if (url === p.respaldo && ok) break; // el respaldo, solo si su canal no ha respondido
      try {
        for (const it of items(await descarga(url))) {
          // La misma noticia con enlace directo y con el de Google (al fallar o recuperarse el canal) cuenta una vez
          if (p.respaldo && [...porUrl.values()].some(e => e.medio === p.nombre && norm(e.titulo) === norm(it.titulo))) continue;
          // Deportes fuera, salvo que haya lío (peleas, agresiones, insultos, detenidos...)
          const esDeporte = /\/(deportes?)\//.test(it.url) || DEPORTE.test(norm(it.titulo));
          if ((esDeporte && !LIO_DEPORTIVO.test(norm(it.titulo + " " + it.texto))) || (NO_PERIODICO.test(it.url) && !esDeporte) || BASURA.test(norm(it.titulo)) || PROGRAMA_RADIO(it.titulo)) continue;
          if (porUrl.has(it.url)) { const e = porUrl.get(it.url); if (!e.img && it.img) e.img = it.img; continue; }
          if (p.soloSiMenciona && !MENCIONA_SEGOVIA.test(norm(it.titulo + " " + it.texto))) continue;
          // Sin fecha en el RSS: cuenta como recién publicada solo si el periódico ya se leía antes (si no, serían cientos de golpe)
          if (viejas.has(it.url)) continue;
          if (it.sinFecha) {
            // Sin fecha en el RSS: se abre el artículo para sacar la fecha de publicación real (pocas por pasada)
            if (sinFechaLeidas >= 25) continue;
            sinFechaLeidas++; await leeArticulo(it.url);
            const f = ultimaFecha.get(it.url);
            if (f && f.getTime() < ahora.getTime() - 7 * 864e5) { viejas.add(it.url); continue; }
            if (f) { it.fecha = f; if (!it.img && ultimaImg.get(it.url)) it.img = ultimaImg.get(it.url); }
            else if (!yaLeidos.has(p.nombre)) { diag.push(`${p.nombre}: sin fecha`); continue; }
          }
          if (isNaN(it.fecha)) { diag.push(`${p.nombre}: sin fecha`); continue; }
          if (it.fecha.getTime() < ahora.getTime() - 7 * 864e5 || it.fecha.getTime() > ahora.getTime() + 36e5) { diag.push(`${p.nombre}: fecha ${it.fecha.toISOString()}`); continue; }
          const texto = it.texto.replace(/La entrada .{0,400}? se public[oó] primero en .*$/i, "").trim();
          porUrl.set(it.url, { medio: p.nombre, ...(it.img ? { img: it.img } : {}), titulo: it.titulo, resumen: recorta(texto && norm(texto) !== norm(it.titulo) ? texto : ""), url: it.url, publicado: (isNaN(it.fecha) ? ahora : it.fecha).toISOString(), llegada: ahora.toISOString(), municipio: municipioDe(it.titulo + " " + texto) });
          n++;
        }
        ok = true;
      } catch {}
    }
    estado.push({ medio: p.nombre, ok, nuevas: n });
  }
  // Lugar de cada noticia con las reglas actuales (las de sección local sin sitio en el titular son de la capital)
  for (const n of porUrl.values()) {
    n.titulo = desEnt(n.titulo); if (n.resumen) n.resumen = desEnt(n.resumen);
    let m = municipioDe(n.titulo + " " + (n.resumen || ""));
    if (m === "General" && !FUERA.test(norm(n.titulo)) && !/\/(castilla-leon|espana|mundo|internacional|nacional)\//.test(n.url)) m = "Segovia";
    n.municipio = m;
  }
  // Noticias sin foto: se toma la imagen principal del artículo (unas pocas por pasada)
  const sinFoto = [...porUrl.values()].filter(n => !n.img && !n.sinFoto).sort((a, b) => b.publicado.localeCompare(a.publicado)).slice(0, 15);
  await Promise.all(sinFoto.map(async n => { await leeArticulo(n.url); const im = ultimaImg.get(n.url); if (im) n.img = im; else n.sinFoto = true; }));
  for (const n of porUrl.values()) if (esPago(n.url)) n.pago = true;

  // Se guardan los últimos 7 días
  const limite = ahora.getTime() - 7 * 864e5;
  const noticias = [...porUrl.values()].filter(n => new Date(n.publicado).getTime() >= limite && new Date(n.publicado).getTime() <= ahora.getTime() + 36e5)
    .sort((a, b) => b.publicado.localeCompare(a.publicado));
  await writeFile(SALIDA_PERIODICOS, JSON.stringify({ actualizado: `${fechaMadrid(ahora)} ${horaMadrid(ahora)}`, estado, leidos: estado.filter(e => e.ok).map(e => e.medio), viejas: [...viejas].slice(-800), noticias }));
  const cuenta = {}; for (const x of diag) { const k = x.replace(/T\d\d:.*$/, ""); cuenta[k] = (cuenta[k] || 0) + 1; }
  console.log("Periódicos descartados por fecha:", JSON.stringify(cuenta).slice(0, 1500));
  console.log("Periódicos:", estado.map(e => `${e.medio} ${e.ok ? "+" + e.nuevas : "FALLO"}`).join(", "), `· ${noticias.length} en total`);
}

/* ------------------------------------------------------------------ */
/* Principal                                                           */
/* ------------------------------------------------------------------ */
async function main() {
  const ahora = new Date();
  const limite = new Date(ahora.getTime() - HORAS_VENTANA * 36e5);
  const estado = [];
  const brutos = [];

  // 1) Feeds de medios
  // Se leen 8 fuentes a la vez para que la actualización no se alargue
  const colaF = FEEDS.map((f, i) => [f, i]); const estadoF = [];
  // Lo último que ha publicado cada fuente en su canal (aunque no pase el filtro): sirve para ver si está parada
  const ultimaFeed = new Map();
  const apuntaUltima = (nombre, its) => { for (const x of its) if (!x.sinFecha && x.fecha && !isNaN(x.fecha) && x.fecha <= Date.now() + 36e5) { const v = ultimaFeed.get(nombre); if (!v || x.fecha > v) ultimaFeed.set(nombre, x.fecha); } };
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (colaF.length) {
      const [f, i] = colaF.shift();
      let ok = false, error = "", n = 0, porRespaldo = false;
      for (const url of [...f.urls, ...(f.respaldo ? [f.respaldo] : [])]) {
        if (url === f.respaldo && ok) break;
        try {
          const its = items(await descarga(url)); apuntaUltima(f.nombre, its);
          // Feeds sin fecha (Tribuna): solo las más recientes, que se fechan con la hora en que aparecen
          for (const it of its.filter((x, k) => !x.sinFecha || k < 12)) {
            if (f.soloSiMenciona && !MENCIONA_SEGOVIA.test(norm(it.titulo + " " + it.texto))) continue;
            if (OPINION.test(it.url)) continue;
            brutos.push({ ...it, medio: f.nombre, directo: url !== f.respaldo, pueblo: f.pueblo, local: f.local === true || (f.local instanceof RegExp && f.local.test(it.url)) }); n++;
          }
          ok = true; porRespaldo = url === f.respaldo; if (!f.todas) break;
        } catch (e) { error = e.message; }
      }
      const [grupo, web] = infoFuente(f);
      estadoF[i] = ok ? { fuente: f.nombre, grupo, web, ok: true, noticias: n, ...(porRespaldo ? { respaldo: true } : {}) } : { fuente: f.nombre, grupo, web, ok: false, error };
    }
  }));
  // Segundo intento, con calma, para las que han fallado (algunos servidores frenan muchas peticiones seguidas)
  let reintentos = 0;
  for (let i = 0; i < FEEDS.length; i++) {
    if (estadoF[i]?.ok || reintentos >= 10) continue;
    reintentos++;
    const f = FEEDS[i];
    await new Promise(r => setTimeout(r, 1500));
    for (const url of f.urls) {
      try {
        let n = 0;
        const its2 = items(await descarga(url)); apuntaUltima(f.nombre, its2);
        for (const it of its2.filter((x, k) => !x.sinFecha || k < 12)) {
          if (f.soloSiMenciona && !MENCIONA_SEGOVIA.test(norm(it.titulo + " " + it.texto))) continue;
          if (OPINION.test(it.url)) continue;
          brutos.push({ ...it, medio: f.nombre, directo: true, pueblo: f.pueblo, local: f.local === true || (f.local instanceof RegExp && f.local.test(it.url)) }); n++;
        }
        estadoF[i] = { ...estadoF[i], ok: true, noticias: n }; delete estadoF[i].error; break;
      } catch (e) { estadoF[i] = { ...estadoF[i], ok: false, error: e.message }; }
    }
  }
  // Un mismo medio con varios canales (portada y sección local) se muestra una vez
  for (const e of estadoF) { const ya = estado.find(x => x.fuente === e.fuente); if (ya) { ya.ok = ya.ok || e.ok; ya.noticias = (ya.noticias || 0) + (e.noticias || 0); if (ya.ok) delete ya.error; } else estado.push({ ...e }); }

  // 2) Google Noticias
  let gTotal = 0, gFallos = 0;
  const turno = new Date().getUTCHours() % 3;
  const busquedas = [...BUSQUEDAS, ...GRUPOS_PUEBLOS.filter((_, i) => i % 3 === turno)];
  for (const q of busquedas) {
    try {
      for (const it of items(await descarga(gnews(q)))) {
        let titulo = it.titulo, medio = (it.fuente || "Google Noticias").replace(/[.\s]+$/, "");
        if (it.fuente && titulo.endsWith(" - " + it.fuente)) titulo = titulo.slice(0, -(it.fuente.length + 3));
        const texto = norm(it.texto) === norm(it.titulo) || norm(it.texto).startsWith(norm(titulo)) ? "" : it.texto;
        if (!MEDIOS_OK.test(norm(medio)) || BASURA.test(norm(titulo)) || /^opinion\b|^tribuna\b|carta al director/.test(norm(titulo))) continue;
        if (!MENCIONA_SEGOVIA.test(norm(titulo + " " + texto))) continue;
        brutos.push({ ...it, titulo, texto, medio, directo: false }); gTotal++;
      }
    } catch (e) { gFallos++; }
    await new Promise(r => setTimeout(r, 900));
  }
  estado.push({ fuente: "Google Noticias", grupo: "Google Noticias", web: "https://news.google.com", busquedas: busquedas.length, ok: gFallos < busquedas.length, noticias: gTotal, error: gFallos ? `${gFallos} búsquedas fallidas` : undefined });
  // Medios que llegan a través de Google Noticias (los que no leemos directamente)
  const directos = new Set(FEEDS.map(f => canonMedio(f.nombre)));
  const viaGoogle = {};
  for (const b of brutos) if (!b.directo) { const m = canonMedio(b.medio); if (!directos.has(m)) viaGoogle[m] = (viaGoogle[m] || 0) + 1; }

  // Hemeroteca: TODO lo que publican nuestros medios (también lo que no pasa el filtro), para buscar en el pasado
  try { await hemeroteca(brutos, ahora); } catch (e) { console.log("Hemeroteca: error", e.message); }

  // 3) Filtrar por fecha y agrupar duplicados (las de medios directos primero: traen mejor enlace y entradilla)
  const recientes = brutos.filter(b => !isNaN(b.fecha) && b.fecha >= limite && b.fecha <= new Date(ahora.getTime() + 36e5))
                          .sort((a, b) => (b.directo - a.directo) || (b.fecha - a.fecha));
  const grupos = [];
  for (const b of recientes) {
    const tk = tokens(b.titulo);
    if (tk.size < 2) continue;
    const yo = { tk, titulo: b.titulo, municipio: conPueblo(municipioDe(b.titulo + " " + b.texto), b.pueblo), dia: fechaMadrid(b.fecha), op: opDe(b.titulo + " " + b.texto) };
    const g = grupos.find(g => mismaNoticia(g, yo));
    if (g) {
      juntaMedios(g.medios, [{ nombre: b.medio, url: b.url }]);
      g.cifras.push(...cifrasDe(b.medio, b.titulo + " " + String(b.texto || "").slice(0, 400)));
      if (!g.texto && b.texto) g.texto = b.texto;
      if ((b.cuerpo || "").length > (g.cuerpo || "").length) g.cuerpo = b.cuerpo;
      if (!g.img && b.img) g.img = b.img;
      if (b.local) g.local = true;
      // La fecha de Google Noticias a veces es anterior a la real (la crónica de la huelga del 11N salía el día 10):
      // si la noticia ya tiene fecha de un medio leído directamente, la de Google no la adelanta
      const fiable = b.directo || !g.directo;
      if (fiable && b.fecha < g.fecha) g.fecha = b.fecha;
      if (fiable && !ORGANIZACIONES.has(b.medio) && (!g.fechaMedio || b.fecha < g.fechaMedio)) g.fechaMedio = b.fecha;
      if (b.directo) g.directo = true;
    } else grupos.push({ ...yo, cifras: cifrasDe(b.medio, b.titulo + " " + String(b.texto || "").slice(0, 400)), pueblo: b.pueblo, titulo: b.titulo, texto: b.texto, cuerpo: b.cuerpo, img: b.img, local: b.local, fecha: b.fecha, directo: !!b.directo, ...(ORGANIZACIONES.has(b.medio) ? {} : { fechaMedio: b.fecha }), medios: [{ nombre: canonMedio(b.medio), url: b.url }] });
  }
  // La hora de la noticia es la del primer periódico que la da: la nota de un partido o sindicato
  // no se muestra sola, así que no debe adelantar la hora (parecería que llegó tarde)
  for (const g of grupos) if (g.fechaMedio) g.fecha = g.fechaMedio;

  // 3b) Leer el cuerpo de las noticias nuevas: lo interesante no siempre está en el titular
  let cache = {};
  try { cache = JSON.parse(await readFile(CACHE, "utf8")); } catch {}
  let previoTmp = { dias: [] };
  try { previoTmp = JSON.parse(await readFile(SALIDA, "utf8")); } catch {}
  const conocidas = new Set((previoTmp.dias || []).flatMap(d => d.noticias.flatMap(n => n.medios.map(m => m.url))));
  const analizada = u => cache[u] && cache[u].v === 5; // las de versiones anteriores se vuelven a leer
  const pendientes = grupos.filter(g => !g.medios.some(m => conocidas.has(m.url) || analizada(m.url)));
  let leidas = 0;
  const conTema = g => UTILES_GLOBAL.some(k => PATRONES[k].test(norm(g.titulo + " " + (g.texto || ""))));
  pendientes.sort((a, b) => conTema(b) - conTema(a));
  const cola = pendientes.slice(0, 100);
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (cola.length) {
      const g = cola.shift();
      let cuerpo = g.cuerpo && g.cuerpo.length > 400 ? g.cuerpo : "";
      const url = g.medios.map(m => m.url).find(u => !/news\.google\./.test(u));
      if (!cuerpo && url) { cuerpo = await leeArticulo(url); if (cuerpo) leidas++; }
      if (!g.img && url && ultimaImg.get(url)) g.img = ultimaImg.get(url);
      const a = analizaCuerpo(g.titulo, cuerpo, g.fecha);
      for (const m of g.medios) cache[m.url] = { ...a, t: Date.now(), ...(m.url === url && ultimaPago.get(url) ? { pago: true } : {}) };
    }
  }));
  // Lo ya analizado en pasadas anteriores también cuenta
  for (const g of grupos) { const m = g.medios.find(m => analizada(m.url)); if (m) g.analisis = cache[m.url]; }
  console.log(`Cuerpos leídos: ${leidas} de ${pendientes.length} noticias nuevas`);

  // 4) Clasificar
  const nuevas = grupos.map(g => {
    const resumen = g.texto ? recorta(sinColas(g.texto)) : "";
    const a = limpiaAnalisis(g.analisis);
    let municipio = conPueblo(municipioDe(g.titulo + " " + resumen), g.pueblo);
    if (a?.pueblo && !ELECTORAL_PROV.test(norm(g.titulo)) && !regionalTit((g.titulo)) && (municipio === "General" || municipio === "Provincia" || (municipio === "Segovia" && UN_PUEBLO.test(norm(g.titulo))))) municipio = a.pueblo;
    else if (municipio === "General" && ELECTORAL_PROV.test(norm(g.titulo))) municipio = nacionalLugar(g.titulo, resumen);
    else if (municipio === "General" && a?.lugar && a.lugar !== "Provincia" && !OTRA_CIUDAD.test(norm(g.titulo)) && !FUERA.test(norm(g.titulo)) && !INTERNACIONAL.test(norm(g.titulo)) && !regionalTit((g.titulo))) municipio = NACIONAL_FIG.test(norm(g.titulo)) ? nacionalLugar(g.titulo, resumen) : a.lugar;
    // «en un pueblo de Segovia», «una localidad segoviana»: el pueblo lo dice el texto
    else if (municipio === "Provincia" && CONCRETO(a?.lugar) && UN_PUEBLO.test(norm(g.titulo))) municipio = a.lugar;
    if (CONCRETO(municipio) && soloComoCarretera(g.titulo + " " + resumen, municipio)) municipio = "Provincia";
    municipio = fueraDeProvincia(g.titulo, municipio);
    if (CONCRETO(municipio) && NACIONAL_FIG.test(norm(g.titulo)) && municipioDe(g.titulo) === "General") municipio = nacionalLugar(g.titulo, resumen);
    if (municipio === "General" && g.local && !FUERA.test(norm(g.titulo)) && !(INTERNACIONAL.test(norm(g.titulo)) && !MENCIONA_SEGOVIA.test(norm(g.titulo))) && !NACIONAL_TREN(norm(g.titulo)) && !(OTRA_CIUDAD.test(norm(g.titulo + " " + resumen)) && !MENCIONA_SEGOVIA.test(norm(g.titulo + " " + resumen)))) municipio = "Segovia"; // sección local de un medio de Segovia
    let { categorias, relevancia, porTexto } = conCuerpo(clasifica(g.titulo, resumen, municipio, soloAyto(g.medios) || soloOrganizacion(g.medios)), a, municipio, g.titulo);
    if (enDeportes(g.medios) && !LIO_DEPORTIVO.test(norm(g.titulo + " " + resumen))) categorias = [];
    const evento = eventoConCuerpo(g.titulo, resumen, g.fecha, categorias, a);
    return {
      ...evento,
      id: hash(norm(g.titulo)),
      titulo: g.titulo, resumen, categorias, municipio, relevancia, ...(porTexto ? { porTexto: true } : {}), ...(g.pueblo ? { pueblo_fuente: g.pueblo } : {}),
      ...(a ? { analisis: a } : {}),
      ...(g.img ? { img: g.img } : {}),
      ...(g.local ? { local: true } : {}),
      ...(cifrasDistintas(g.cifras).length ? { cifras: cifrasDistintas(g.cifras) } : {}),
      // Los de pago, al final: así el primer enlace es una versión que se puede leer entera
      medios: g.medios.map(m => cache[m.url]?.pago || esPago(m.url) ? { ...m, pago: true } : m).sort((x, y) => (x.pago ? 1 : 0) - (y.pago ? 1 : 0)),
      publicado: g.fecha.toISOString(),
      hora: horaMadrid(g.fecha),
      _dia: fechaMadrid(g.fecha),
    };
  });

  // Fuera lo que no es de interés (deportes, cultura, economía...) y lo que no menciona Segovia ni ningún pueblo
  const interesa = n => n.categorias.length > 0 && n.municipio !== "General" && !relleno(n);
  const antes = nuevas.length;
  // Registro de lo descartado en esta pasada (para revisar que el filtro no tire nada bueno)
  const motivo = n => !n.categorias.length ? "sin tema" : n.municipio === "General" ? "fuera de Segovia" : "relleno";
  const descartadas = nuevas.filter(n => !interesa(n)).map(n => ({ m: motivo(n), t: n.titulo, p: n.municipio, c: n.categorias, f: n.medios[0]?.nombre }));
  await writeFile(new URL("../datos/descartadas.json", import.meta.url), JSON.stringify({ hora: horaMadrid(ahora), total: nuevas.length, descartadas }, null, 0));
  for (let i = nuevas.length - 1; i >= 0; i--) if (!interesa(nuevas[i])) nuevas.splice(i, 1);
  console.log(`Descartadas por no ser de interés: ${antes - nuevas.length}`);

  // 5) Fusionar con el histórico
  let previo = { dias: [] };
  try { previo = JSON.parse(await readFile(SALIDA, "utf8")); } catch {}
  const porDia = new Map((previo.dias || []).map(d => [d.fecha, { ...d, noticias: [...(d.noticias || [])] }]));
  const existentes = [...porDia.values()].flatMap(d => d.noticias.map(n => ({ n, tk: tokens(n.titulo), titulo: n.titulo, municipio: n.municipio, dia: d.fecha, op: opDe(n.titulo + " " + (n.resumen || "")) })));
  let añadidas = 0;
  for (const n of nuevas) {
    const yo = { tk: tokens(n.titulo), titulo: n.titulo, municipio: n.municipio, dia: n._dia, op: opDe(n.titulo + " " + (n.resumen || "")) };
    const ya = existentes.find(e => e.n.id === n.id || comparteUrl(e.n, n) || mismaNoticia(e, yo));
    if (ya) { // añade enlaces de otros medios a la que ya estaba
      if (n.publicado && (!ya.n.publicado || n.publicado < ya.n.publicado)) { ya.n.publicado = n.publicado; ya.n.hora = n.hora; }
      if (!ya.n.resumen && n.resumen) ya.n.resumen = n.resumen;
      if (!ya.n.analisis && n.analisis) ya.n.analisis = n.analisis; // otro medio cuenta más en el cuerpo
      if (!ya.n.img && n.img) ya.n.img = n.img;
      if (n.local) ya.n.local = true;
      juntaMedios(ya.n.medios, n.medios);
      continue;
    }
    const { _dia, ...limpio } = n;
    if (!porDia.has(_dia)) porDia.set(_dia, { fecha: _dia, noticias: [] });
    porDia.get(_dia).noticias.push(limpio);
    existentes.push({ n: limpio, ...yo });
    añadidas++;
  }

  // 5a) Limpieza del histórico con las reglas actuales (pueblo, medios de fuera, páginas de relleno)
  const separados = new Set();
  const DIRECTOS = new Set(FEEDS.map(f => canonMedio(f.nombre)));
  const ahoraHM = horaMadrid(ahora), hoyF = fechaMadrid(ahora);
  for (const d of porDia.values()) {
    d.noticias = d.noticias.filter(n => {
      // Sin fecha de publicación real (noticias de las primeras cargas): fuera, se vuelven a recoger con su fecha correcta
      if (!n.publicado) return false;
      if (BASURA.test(norm(n.titulo))) return false;
      juntaMedios(n.medios, []);
      n.medios = n.medios.filter(m => DIRECTOS.has(m.nombre) || MEDIOS_OK.test(norm(m.nombre)));
      if (!n.medios.length || n.medios.every(m => OPINION.test(m.url))) return false;
      // Fuentes regionales que solo valen si mencionan Segovia o un pueblo
      if (n.medios.every(m => SOLO_SI_MENCIONA.has(m.nombre)) && !MENCIONA_SEGOVIA.test(norm(n.titulo + " " + (n.resumen || "")))) return false;
      // El pueblo por defecto lo da la fuente actual (no lo guardado)
      const pf = [...new Set(n.medios.map(m => PUEBLO_DE_FUENTE.get(m.nombre)).filter(Boolean))];
      if (pf.length === 1) n.pueblo_fuente = pf[0]; else delete n.pueblo_fuente;
      if (!n.analisis) { const m = n.medios.find(m => cache[m.url]); if (m) n.analisis = limpiaAnalisis(cache[m.url]); }
      if (!n.analisis) delete n.analisis;
      if (n.resumen) n.resumen = sinColas(desEnt(n.resumen));
      n.titulo = desEnt(n.titulo);
      // Lo leído del cuerpo se revalida con las reglas actuales sobre la frase guardada
      if (n.analisis?.extracto && FRASE_BASURA.test(n.analisis.extracto)) delete n.analisis.extracto;
      if (n.analisis?.cats && n.analisis.extracto) { const ne = norm(n.analisis.extracto); n.analisis.cats = n.analisis.cats.filter(k => new RegExp(FUERTE[k].source).test(ne)); if (!n.analisis.cats.length) delete n.analisis.cats; }
      // Noticia internacional (Ucrania, Gaza…) sin Segovia: no hereda pueblo y se sueltan enlaces que no son de ese tema
      if (INTERNACIONAL.test(norm(n.titulo)) && !MENCIONA_SEGOVIA.test(norm(n.titulo))) {
        delete n.analisis;
        const delTema = m => INTERNACIONAL.test(norm(decodeURIComponent(String(m.url))).replace(/[^a-z0-9]+/g, " "));
        const q = n.medios.filter(delTema);
        if (q.length && q.length < n.medios.length) { n.medios.filter(m => !delTema(m)).forEach(m => separados.add(m.url)); n.medios = q; }
      }
      let nuevo = conPueblo(municipioDe(n.titulo + " " + (n.resumen || "")), n.pueblo_fuente);
      if (n.analisis?.pueblo && !ELECTORAL_PROV.test(norm(n.titulo)) && !regionalTit((n.titulo)) && (nuevo === "General" || nuevo === "Provincia" || (nuevo === "Segovia" && UN_PUEBLO.test(norm(n.titulo))))) nuevo = n.analisis.pueblo;
      else if (nuevo === "General" && ELECTORAL_PROV.test(norm(n.titulo))) nuevo = nacionalLugar(n.titulo, n.resumen);
      else if (nuevo === "General" && n.analisis?.lugar && n.analisis.lugar !== "Provincia" && !OTRA_CIUDAD.test(norm(n.titulo)) && !FUERA.test(norm(n.titulo)) && !INTERNACIONAL.test(norm(n.titulo)) && !regionalTit((n.titulo))) nuevo = NACIONAL_FIG.test(norm(n.titulo)) ? nacionalLugar(n.titulo, n.resumen) : n.analisis.lugar;
      else if (nuevo === "Provincia" && CONCRETO(n.analisis?.lugar) && UN_PUEBLO.test(norm(n.titulo))) nuevo = n.analisis.lugar;
      if (CONCRETO(nuevo) && soloComoCarretera(n.titulo + " " + (n.resumen || ""), nuevo)) nuevo = "Provincia";
      n.municipio = nuevo;
      n.municipio = fueraDeProvincia(n.titulo, n.municipio);
      if (CONCRETO(n.municipio) && NACIONAL_FIG.test(norm(n.titulo)) && municipioDe(n.titulo) === "General") n.municipio = nacionalLugar(n.titulo, n.resumen);
      if (n.municipio === "General" && n.local && !FUERA.test(norm(n.titulo)) && !(INTERNACIONAL.test(norm(n.titulo)) && !MENCIONA_SEGOVIA.test(norm(n.titulo))) && !NACIONAL_TREN(norm(n.titulo)) && !(OTRA_CIUDAD.test(norm(n.titulo + " " + (n.resumen || ""))) && !MENCIONA_SEGOVIA.test(norm(n.titulo + " " + (n.resumen || ""))))) n.municipio = "Segovia";
      // Enlaces de otro pueblo que se juntaron por error (se ve en la dirección: «...-en-el-espinar/»):
      // se separan y la próxima pasada los recoge como noticia propia
      if (CONCRETO(n.municipio) && n.medios.length > 1) {
        const pn = norm(n.municipio).replace(/[^a-z0-9]+/g, " ").trim();
        const propio = [n.municipio, ...Object.keys(ALIAS).filter(k => ALIAS[k] === n.municipio)].map(x => norm(x).replace(/[^a-z0-9]+/g, " ").trim());
        const ajeno = m => { const slug = " " + norm(decodeURIComponent(String(m.url).replace(/^https?:\/\/[^/]+/, ""))).replace(/[^a-z0-9]+/g, " ") + " ";
          if (/news google/.test(slug) || propio.some(x => slug.includes(" " + x + " "))) return false;
          return MUNI_SLUG.some(([mu, x]) => mu !== n.municipio && slug.includes(" " + x + " ")); };
        const quedan = n.medios.filter(m => !ajeno(m));
        if (quedan.length && quedan.length < n.medios.length) { n.medios.filter(ajeno).forEach(m => separados.add(m.url)); n.medios = quedan; }
      }
      // Enlaces cuya dirección no comparte ni una palabra con el titular del grupo (ni dos con los demás enlaces):
      // se juntaron por error (p. ej. «borrasca-bruna…» dentro de la huelga) y se separan
      if (n.medios.length > 1) {
        const tkS = m => { const u = decodeURIComponent(String(m.url)); if (/news\.google|\/rss\/articles\//.test(u)) return null;
          return [...tokens(u.replace(/^https?:\/\/[^/]+/, "").replace(/[-_/.]+/g, " ").replace(/\b(\d{5,}\w*|nt|html?|art|noticias?|z[0-9a-f]{6,})\b/g, " "))].filter(x => !TK_GENERICO.has(x)); };
        const T = new Set([...tokens(n.titulo)].filter(x => !TK_GENERICO.has(x)));
        const sl = n.medios.map(tkS);
        const suelto = i => { const S = sl[i]; if (!S || S.length < 3) return false; if (S.some(x => T.has(x))) return false;
          return !sl.some((o, j) => j !== i && o && o.some(x => T.has(x)) && o.filter(x => S.includes(x) && !TK_SUCESO_GEN.has(x)).length >= 2); };
        const fuera = n.medios.filter((_, i) => suelto(i));
        if (fuera.length && fuera.length < n.medios.length) { fuera.forEach(m => separados.add(m.url)); n.medios = n.medios.filter(m => !fuera.includes(m)); }
      }
      // Webs municipales de otro pueblo que se agruparon por error
      if (CONCRETO(n.municipio)) { const m2 = n.medios.filter(m => !/^Ayuntamiento de /.test(m.nombre) || m.nombre === "Ayuntamiento de " + n.municipio); if (m2.length) n.medios = m2; }
      const c = conCuerpo(clasifica(n.titulo, n.resumen || "", n.municipio, soloAyto(n.medios) || soloOrganizacion(n.medios)), n.analisis, n.municipio, n.titulo);
      n.categorias = c.categorias; n.relevancia = c.relevancia;
      if (enDeportes(n.medios) && !LIO_DEPORTIVO.test(norm(n.titulo + " " + (n.resumen || "")))) n.categorias = [];
      // Desaparecida ya localizada (lo dice otro medio del grupo): deja de ser Importante y se marca
      if (/desaparecid|\bbusca/.test(norm(n.titulo)) && n.medios.some(m => /locali[zc]|hallad|encontrad|aparecid|aparece/.test(norm(decodeURIComponent(String(m.url)))))) { n.resuelta = "Localizada"; if (n.relevancia === "alta") n.relevancia = "media"; } else delete n.resuelta;
      if (c.porTexto) n.porTexto = true; else delete n.porTexto;
      // Evento guardado de un análisis antiguo que hoy no se sostiene (errata de fecha, crónica en pasado): fuera
      if (n.analisis?.evento?.frase && !eventoDe(n.analisis.evento.frase, "", new Date(n.publicado), ["social"]).fecha_evento) delete n.analisis.evento;
      delete n.fecha_evento; delete n.hora_evento; delete n.convocatoria;
      Object.assign(n, eventoConCuerpo(n.titulo, n.resumen || "", new Date(n.publicado), n.categorias, n.analisis));
      if (!interesa(n)) return false;
      if (n.municipio === "Segovia" && n.relevancia === "alta" && !altaEnCapital(norm(n.titulo), n.categorias)) n.relevancia = "media";
      return true;
    });
  }

  // 5b) Repaso de los últimos 4 días: junta duplicados que se colaron antes y unifica nombres de medios
  const desde = fechaMadrid(new Date(ahora.getTime() - 4 * 864e5));
  const NIVEL = { alta: 0, media: 1, baja: 2 };
  const recientesH = [...porDia.values()].filter(d => d.fecha >= desde).sort((a, b) => a.fecha.localeCompare(b.fecha))
    .flatMap(d => d.noticias.map(n => ({ n, d, tk: tokens(n.titulo), titulo: n.titulo, municipio: n.municipio, dia: d.fecha, op: opDe(n.titulo + " " + (n.resumen || "")) })));
  const borrar = new Set();
  for (let i = 0; i < recientesH.length; i++) {
    const a = recientesH[i]; if (borrar.has(a.n)) continue;
    juntaMedios(a.n.medios, []);
    for (let j = i + 1; j < recientesH.length; j++) {
      const b = recientesH[j]; if (borrar.has(b.n) || !(comparteUrl(a.n, b.n) || mismaNoticia(a, b))) continue;
      if (CONCRETO(b.n.municipio) && !CONCRETO(a.n.municipio)) a.n.municipio = b.n.municipio; // se queda el pueblo concreto
      // Si la otra es de un día posterior (la historia ha avanzado), se queda el titular más reciente
      if (b.dia > a.dia && b.n.publicado) { for (const k of ["titulo", "resumen", "publicado", "hora", "id", "analisis", "img"]) if (b.n[k]) a.n[k] = b.n[k]; a.n.medios = [...b.n.medios]; }
      juntaMedios(a.n.medios, b.n.medios);
      if (!a.n.resumen && b.n.resumen) a.n.resumen = b.n.resumen;
      if (!a.n.img && b.n.img) a.n.img = b.n.img;
      if (b.n.publicado && (!a.n.publicado || b.n.publicado < a.n.publicado)) a.n.publicado = b.n.publicado;
      if (!a.n.fecha_evento && b.n.fecha_evento) { a.n.fecha_evento = b.n.fecha_evento; a.n.hora_evento = b.n.hora_evento; }
      if ((NIVEL[b.n.relevancia] ?? 2) < (NIVEL[a.n.relevancia] ?? 2)) a.n.relevancia = b.n.relevancia;
      borrar.add(b.n);
    }
  }
  for (const d of porDia.values()) d.noticias = d.noticias.filter(n => !borrar.has(n));
  if (borrar.size) console.log(`Duplicados unidos: ${borrar.size}`);

  // 5b2) Enlaces de pago (también en lo ya guardado): marcados y al final, para que el primero se pueda leer entero
  for (const d of porDia.values()) for (const n of d.noticias)
    n.medios = n.medios.map(m => esPago(m.url) ? { ...m, pago: true } : m).sort((x, y) => (x.pago ? 1 : 0) - (y.pago ? 1 : 0));
  // 5b3) Versión gratuita: las noticias que solo tienen enlace de pago se buscan en Google Noticias en otros medios.
  // Si otro medio cuenta la misma historia, se añade como primer enlace (la de pago queda al final).
  let gratisBusq = 0, gratisHalladas = 0;
  const desdeGratis = fechaMadrid(new Date(ahora.getTime() - 4 * 864e5));
  const soloPago = [...porDia.values()].filter(d => d.fecha >= desdeGratis).flatMap(d => d.noticias.map(n => ({ n, dia: d.fecha })))
    .filter(({ n }) => n.medios.length && n.medios.every(m => m.pago) && (n.gratisIntentos || 0) < 4 && (!n.gratisBuscada || ahora.getTime() - n.gratisBuscada > 3 * 36e5))
    .slice(0, 10);
  for (const { n, dia } of soloPago) {
    n.gratisBuscada = ahora.getTime(); n.gratisIntentos = (n.gratisIntentos || 0) + 1; gratisBusq++;
    const palabras = String(n.titulo).replace(/["'«»“”‘’:,.¿?¡!()]/g, " ").split(/\s+/).filter(w => w.length > 3 && !VACIAS.has(norm(w))).slice(0, 7);
    if (palabras.length < 3) continue;
    // Dos búsquedas: con las primeras palabras + Segovia (sin límite de fecha) y con más palabras (última semana)
    const urlsG = [palabras.slice(0, 5).join(" ") + (/segovia/i.test(n.titulo) ? "" : " Segovia"), palabras.join(" ") + " when:7d"]
      .map(q => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=es&gl=ES&ceid=ES:es`);
    const yo = { tk: tokens(n.titulo), titulo: n.titulo, municipio: n.municipio, dia };
    const candidatas = [];
    for (const uG of urlsG) { try {
      for (const it of items(await descarga(uG))) {
        if (Math.abs(new Date(fechaMadrid(it.fecha)) - new Date(dia)) > 5 * 864e5) continue; // de esos días, no de otros
        let titulo = it.titulo; const medio = (it.fuente || "").replace(/[.\s]+$/, "");
        if (it.fuente && titulo.endsWith(" - " + it.fuente)) titulo = titulo.slice(0, -(it.fuente.length + 3));
        const nombre = canonMedio(medio);
        if (!medio || nombre === "El Norte de Castilla" || esPago(it.url) || !MEDIOS_OK.test(norm(medio))) continue;
        if (OTRA_PROVINCIA.test(norm(titulo)) && !/segovia/.test(norm(titulo))) continue; // la misma noticia, pero de otra provincia
        const otro = { tk: tokens(titulo), titulo, municipio: conPueblo(municipioDe(titulo), null), dia: fechaMadrid(it.fecha) };
        let comunes = 0; for (const w of yo.tk) if (otro.tk.has(w)) comunes++;
        if (!(mismaNoticia(yo, otro) || (parecido(yo.tk, otro.tk) >= 0.45 && comunes >= 3))) continue;
        // Mejor un medio de Segovia y un titular que hable de Segovia
        const puntos = parecido(yo.tk, otro.tk) + (/segovia/.test(norm(titulo)) ? 0.5 : 0) + (/segovia|adelantado|cuellar|nordeste|tribuna/.test(norm(medio)) ? 0.5 : 0);
        if (!candidatas.some(c => c.url === it.url)) candidatas.push({ nombre, url: it.url, puntos });
      }
    } catch {}
    await new Promise(r => setTimeout(r, 900)); }
    if (candidatas.length) {
      candidatas.sort((a, b) => b.puntos - a.puntos);
      juntaMedios(n.medios, candidatas.slice(0, 2).map(({ nombre, url }) => ({ nombre, url })));
      n.medios.sort((x, y) => (x.pago ? 1 : 0) - (y.pago ? 1 : 0));
      gratisHalladas++; n.gratisIntentos = 99; // encontrada: no se vuelve a buscar
    }
  }
  if (gratisBusq) console.log(`Versión gratuita: ${gratisHalladas} encontradas de ${gratisBusq} noticias de pago buscadas`);
  // 5c) Cada noticia en el día en que se publicó de verdad
  for (const d of [...porDia.values()]) {
    for (const n of [...d.noticias]) {
      const dia = fechaMadrid(new Date(n.publicado));
      n.hora = horaMadrid(new Date(n.publicado));
      if (dia !== d.fecha) {
        d.noticias.splice(d.noticias.indexOf(n), 1);
        if (!porDia.has(dia)) porDia.set(dia, { fecha: dia, noticias: [] });
        porDia.get(dia).noticias.push(n);
      }
    }
  }
  const hoy = fechaMadrid(ahora);
  if (!porDia.has(hoy)) porDia.set(hoy, { fecha: hoy, noticias: [] });
  porDia.get(hoy).generado = horaMadrid(ahora);
  const corte = fechaMadrid(new Date(ahora.getTime() - DIAS_HISTORICO * 864e5));
  // 5c) Convocatorias y visitas canceladas: si una noticia posterior dice que se suspende o cancela, sale de la agenda
  const CANCELA = /cancela|suspend|desconvoc|aplaza|anula|se cae|no se celebrara|pospone/;
  const todasN = [...porDia.values()].flatMap(d => d.noticias.map(n => ({ n, dia: d.fecha })));
  for (const { n, dia } of todasN) {
    delete n.cancelada;
    if (!n.fecha_evento && !n.convocatoria) continue;
    const tkN = tokens(n.titulo), pN = personas(n.titulo);
    const anula = todasN.find(o => o.n !== n && o.dia >= dia && CANCELA.test(norm(o.n.titulo)) && !CANCELA.test(norm(n.titulo))
      && (!CONCRETO(n.municipio) || !CONCRETO(o.n.municipio) || n.municipio === o.n.municipio)
      && (personas(o.n.titulo).some(x => pN.includes(x)) || [...tokens(o.n.titulo)].filter(w => tkN.has(w)).length >= 2));
    if (anula) n.cancelada = anula.n.titulo;
  }
  // Las noticias viejas se borran, salvo las que anuncian algo que todavía no ha pasado (siguen en la agenda)
  for (const d of porDia.values()) if (d.fecha < corte) d.noticias = d.noticias.filter(n => n.fecha_evento && n.fecha_evento >= hoy);
  const dias = [...porDia.values()].filter(d => d.fecha >= corte || d.noticias.length).sort((a, b) => b.fecha.localeCompare(a.fecha));
  // Caché de cuerpos analizados: 5 días
  for (const [u, v] of Object.entries(cache)) if (Date.now() - (v.t || 0) > 5 * 864e5) delete cache[u];
  await writeFile(CACHE, JSON.stringify(cache));

  // Noticias de interés sin foto: se toma la imagen principal del artículo (unas pocas por pasada)
  const sinFotoN = dias.flatMap(d => d.noticias).filter(n => !n.img && !n.sinFoto).slice(0, 12);
  await Promise.all(sinFotoN.map(async n => {
    const u = n.medios.map(m => m.url).find(x => !/news\.google\./.test(x));
    if (!u) { n.sinFoto = true; return; }
    await leeArticulo(u); const im = ultimaImg.get(u); if (im) n.img = im; else n.sinFoto = true;
  }));
  // Medios y fuentes: cuándo aportó cada una su última noticia de interés («aporta») y cuándo publicó algo («ultima»).
  // Si en esta pasada no se sabe (más de 21 días o sin respuesta), se conserva lo que se sabía de antes.
  const aporta = {};
  for (const d of dias) for (const n of d.noticias) for (const m of n.medios || []) {
    const k = canonMedio(m.nombre), f = n.publicado ? fechaMadrid(new Date(n.publicado)) : d.fecha;
    if (!aporta[k] || f > aporta[k]) aporta[k] = f;
  }
  const antesF = new Map((previo.fuentes || []).map(f => [f.fuente, f]));
  for (const e of estado) {
    const a = aporta[canonMedio(e.fuente)] || antesF.get(e.fuente)?.aporta; if (a) e.aporta = a;
    const u = ultimaFeed.get(e.fuente); const uu = u ? fechaMadrid(u) : antesF.get(e.fuente)?.ultima; if (uu) e.ultima = uu;
  }
  const salida = {
    actualizado: `${hoy} ${horaMadrid(ahora)}`,
    fuentes: estado,
    via_google: Object.entries(viaGoogle).sort((a, b) => b[1] - a[1]).slice(0, 40),
    dias,
  };
  await writeFile(SALIDA, JSON.stringify(salida, null, 0));
  // Aviso diminuto para la web: cada 10 minutos mira solo esto (unos bytes) y descarga las noticias si ha cambiado
  await writeFile(new URL("../public/version.json", import.meta.url), JSON.stringify({ actualizado: salida.actualizado }));
  try { await archivar(dias, ahora); } catch (e) { console.log("Archivo: error", e.message); }
  try { await periodicos(ahora); } catch (e) { console.log("Periódicos: error", e.message); }
  console.log(`Noticias leídas: ${brutos.length}. Agrupadas: ${grupos.length}. Nuevas añadidas: ${añadidas}.`);
  for (const e of estado) console.log(` - ${e.fuente}: ${e.ok ? "ok (" + e.noticias + ")" : "FALLO " + e.error}`);
}

// Archivo histórico: todo lo que ha pasado el filtro, guardado por meses (public/archivo/AAAA-MM.json) para buscar en el pasado.
// Los días de las últimas 3 semanas se copian tal cual están ahora (con las reglas actuales); los anteriores ya no se tocan.
// Hemeroteca completa: titular, resumen corto, medio, fecha y enlace de todo lo leído, por meses (public/hemeroteca/AAAA-MM.json).
// Solo suma: lo ya guardado no se borra. No guarda el texto completo de los artículos.
async function hemeroteca(brutos, ahora) {
  const DIR = new URL("../public/hemeroteca/", import.meta.url);
  await mkdir(DIR, { recursive: true });
  const porMes = new Map();
  for (const b of brutos) {
    if (!b.titulo || !b.url || isNaN(b.fecha) || b.fecha > new Date(ahora.getTime() + 36e5)) continue;
    if (b.fecha < new Date(ahora.getTime() - 60 * 864e5)) continue; // la hemeroteca empieza ahora: lo muy antiguo que traen algunas webs no se guarda
    if (BASURA.test(norm(b.titulo))) continue;
    const f = fechaMadrid(b.fecha), mes = f.slice(0, 7);
    if (!porMes.has(mes)) porMes.set(mes, []);
    const r = recorta(sinColas(limpia(b.texto || "")), 220);
    const p = municipioDe(b.titulo + " " + r);
    porMes.get(mes).push({ t: b.titulo, u: b.url, f: f + " " + horaMadrid(b.fecha), m: canonMedio(b.medio), ...(r && norm(r) !== norm(b.titulo) ? { r } : {}), ...(p && p !== "General" ? { p } : {}) });
  }
  let indice = { meses: [] };
  try { indice = JSON.parse(await readFile(new URL("indice.json", DIR), "utf8")); } catch {}
  for (const [mes, nuevas] of porMes) {
    const fich = new URL(mes + ".json", DIR);
    let arc = { mes, n: [] };
    try { arc = JSON.parse(await readFile(fich, "utf8")); } catch {}
    const urls = new Set(arc.n.map(x => x.u)), tits = new Set(arc.n.map(x => norm(x.t) + "|" + x.m));
    for (const x of nuevas) { const k = norm(x.t) + "|" + x.m; if (urls.has(x.u) || tits.has(k)) continue; urls.add(x.u); tits.add(k); arc.n.push(x); }
    arc.n.sort((a, b) => b.f.localeCompare(a.f));
    await writeFile(fich, JSON.stringify(arc));
    indice.meses = [...indice.meses.filter(x => x.mes !== mes), { mes, n: arc.n.length }].sort((a, b) => b.mes.localeCompare(a.mes));
  }
  indice.actualizado = `${fechaMadrid(ahora)} ${horaMadrid(ahora)}`;
  await writeFile(new URL("indice.json", DIR), JSON.stringify(indice));
}

async function archivar(dias, ahora) {
  const DIR = new URL("../public/archivo/", import.meta.url);
  await mkdir(DIR, { recursive: true });
  const ventana = fechaMadrid(new Date(ahora.getTime() - 21 * 864e5));
  const limpiaN = ({ sinFoto, porTexto, pueblo_fuente, local, gratisBuscada, gratisIntentos, ...n }) => n;
  const porMes = new Map();
  for (const d of dias) { const m = d.fecha.slice(0, 7); if (!porMes.has(m)) porMes.set(m, []); porMes.get(m).push(d); }
  // También los meses de la ventana aunque hoy no tengan días (para vaciar días que ya no tienen nada)
  for (let t = new Date(ventana + "T12:00:00Z"); fechaMadrid(t) <= fechaMadrid(ahora); t = new Date(t.getTime() + 864e5)) { const m = fechaMadrid(t).slice(0, 7); if (!porMes.has(m)) porMes.set(m, []); }
  let indice = { meses: [] };
  try { indice = JSON.parse(await readFile(new URL("indice.json", DIR), "utf8")); } catch {}
  for (const [mes, ds] of porMes) {
    const f = new URL(mes + ".json", DIR);
    let arc = { mes, dias: {} };
    try { arc = JSON.parse(await readFile(f, "utf8")); } catch {}
    for (const fecha of Object.keys(arc.dias)) if (fecha >= ventana) delete arc.dias[fecha];
    for (const d of ds) {
      const nuevas = d.noticias.map(limpiaN);
      if (d.fecha >= ventana) arc.dias[d.fecha] = nuevas;
      else { const ya = arc.dias[d.fecha] || []; const ids = new Set(ya.map(n => n.id)); arc.dias[d.fecha] = [...ya, ...nuevas.filter(n => !ids.has(n.id))]; }
    }
    for (const k of Object.keys(arc.dias)) if (!arc.dias[k].length) delete arc.dias[k];
    const n = Object.values(arc.dias).reduce((a, l) => a + l.length, 0);
    await writeFile(f, JSON.stringify(arc));
    indice.meses = [...indice.meses.filter(x => x.mes !== mes), ...(n ? [{ mes, n }] : [])].sort((a, b) => b.mes.localeCompare(a.mes));
  }
  indice.actualizado = `${fechaMadrid(ahora)} ${horaMadrid(ahora)}`;
  await writeFile(new URL("indice.json", DIR), JSON.stringify(indice));
}

main().catch(e => { console.error(e); process.exit(1); });
