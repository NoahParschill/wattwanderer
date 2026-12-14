// Liest den OSM-Korridor des Alpe-Adria-Radwegs aus den Geofabrik-Auszügen aller drei Länder
import { extract } from '../lib/osm.js';
const D = 'data/raw/osm/';
await extract('alpe-adria', [{ file: D + 'oberbayern.osm.pbf', cc: 'DE' }, { file: D + 'austria.osm.pbf', cc: 'AT' }, { file: D + 'nord-est.osm.pbf', cc: 'IT' }], t => console.log(t));
console.log('FERTIG');
