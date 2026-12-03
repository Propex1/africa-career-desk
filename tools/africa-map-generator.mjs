import fs from 'fs';
const base = process.argv[2];
const topo = JSON.parse(fs.readFileSync(base + '/node_modules/world-atlas/countries-50m.json', 'utf8'));
const { feature } = await import(base + '/node_modules/topojson-client/dist/topojson-client.js');
const d3 = await import(base + '/node_modules/d3-geo/dist/d3-geo.mjs');
const all = feature(topo, topo.objects.countries).features;
const AF = ["Algeria","Angola","Benin","Botswana","Burkina Faso","Burundi","Cameroon","Central African Rep.","Chad","Comoros","Congo","Dem. Rep. Congo","Côte d'Ivoire","Djibouti","Egypt","Eq. Guinea","Eritrea","eSwatini","Ethiopia","Gabon","Gambia","Ghana","Guinea","Guinea-Bissau","Kenya","Lesotho","Liberia","Libya","Madagascar","Malawi","Mali","Mauritania","Morocco","Mozambique","Namibia","Niger","Nigeria","Rwanda","Senegal","Sierra Leone","Somalia","Somaliland","South Africa","S. Sudan","Sudan","Tanzania","Togo","Tunisia","Uganda","Zambia","Zimbabwe","W. Sahara"];
const HL = ["Morocco","Egypt","Senegal","Côte d'Ivoire","Ghana","Nigeria","Kenya","Rwanda","South Africa"];
const af = all.filter(f => AF.includes(f.properties.name));
const missing = AF.filter(n => !af.find(f => f.properties.name === n));
const W = 536; const FC = { type: 'MultiPoint', coordinates: [[-17.6, 14.7], [51.4, 11.8], [10.0, 37.4], [-6, 35.9], [20.0, -34.9], [50.5, -25.6], [32.5, 31.5]] };
const proj = d3.geoAzimuthalEqualArea().rotate([-18, -2]).fitWidth(W - 28, FC);
const b0 = d3.geoPath(proj).bounds(FC); proj.translate([proj.translate()[0] + 14 - b0[0][0], proj.translate()[1] + 12 - b0[0][1]]);
const H = Math.ceil(b0[1][1] - b0[0][1] + 24);
const step = 9.2, dy = step * 0.866;
const navy = [], green = [];
let row = 0;
for (let y = 4; y < H; y += dy, row++) {
  for (let x = (row % 2 ? step / 2 : 0) + 3; x < W; x += step) {
    const ll = proj.invert([x, y]); if (!ll) continue;
    const f = af.find(f => d3.geoContains(f, ll));
    if (!f) continue;
    (HL.includes(f.properties.name) ? green : navy).push([x, y]);
  }
}
const circ = (pts, r) => pts.map(([x, y]) => `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}"/>`).join('');
const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">${body}</svg>`;
fs.writeFileSync('africa2-dots.svg', svg(`<g fill="#142b3f" fill-opacity="0.22">${circ(navy, 2.1)}</g><g fill="#16522a" fill-opacity="0.42">${circ(green, 2.1)}</g>`));
fs.writeFileSync('africa2-dots-light.svg', svg(`<g fill="#fbfbf8">${circ(navy.concat(green), 2.1)}</g>`));
const cities = { Casablanca: [-7.6, 33.6], Cairo: [31.2, 30.0], Dakar: [-17.4, 14.7], Abidjan: [-4.0, 5.3], Accra: [-0.2, 5.6], Lagos: [3.4, 6.5], Nairobi: [36.8, -1.3], Kigali: [30.1, -1.9], Johannesburg: [28.0, -26.2], 'Cape Town': [18.4, -33.9] };
const P = {}; for (const k in cities) P[k] = proj(cities[k]).map(v => +v.toFixed(1));
const arc = (a, b, bend) => { const [x1, y1] = P[a], [x2, y2] = P[b]; const mx = (x1 + x2) / 2, my = (y1 + y2) / 2; const dx = x2 - x1, dy2 = y2 - y1; const L = Math.hypot(dx, dy2); let nx = -dy2 / L, ny = dx / L; if (ny > 0) { nx = -nx; ny = -ny; } const k = L * (bend || 0.28); return `M${x1} ${y1} Q${(mx + nx * k).toFixed(1)} ${(my + ny * k).toFixed(1)} ${x2} ${y2}`; };
const routes = [['Casablanca','Lagos'],['Dakar','Abidjan'],['Lagos','Nairobi'],['Cairo','Nairobi'],['Nairobi','Johannesburg'],['Lagos','Johannesburg'],['Johannesburg','Cape Town'],['Accra','Kigali']].map(r => arc(r[0], r[1]));
console.log(JSON.stringify({ missing, n: navy.length + green.length, P, routes }, null, 1));
