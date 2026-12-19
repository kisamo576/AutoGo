function createCityMap({sites, choose, pin, visited, warn}) {
  const $ = id => document.getElementById(id);
  const position = s => [s.lat, s.lon];
  const label = s => s.name + ' · ' + s.address;
  const markers = new Map();
  let map, layer;
  function initMap() {
    if (!window.L) {
      warn('Карта не загрузилась. Список мест и записи доступны ниже.');
      $('map').hidden = true;
      $('panel').style.gridArea = '1 / 1 / -1 / -1';
      return;
    }
    map = L.map('map', { minZoom: 10, maxZoom: 19 }).setView([53.67,23.83],12);
    layer = (L.markerClusterGroup ? L.markerClusterGroup({
      maxClusterRadius: 42, showCoverageOnHover: false, animate: false,
      iconCreateFunction(group) {
        const children = group.getAllChildMarkers();
        const kinds = new Set(children.map(m => m.options.kind));
        const color = kinds.size === 1 ? children[0].options.kind : 'mixed';
        const visited = children.some(m => m.options.icon.options.className === 'visited');
        return L.divIcon({
          className: visited ? 'visited' : 'group',
          html: `<span class="pin cluster ${color}">${children.length}</span>`,
          iconSize: [36,36]
        });
      }
    }) : L.layerGroup()).addTo(map);
    let loaded = false;
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    }).on('tileload', () => { loaded = true; })
      .on('load', () => { if (!loaded) warn('Не удалось загрузить улицы карты. Выберите место из списка.'); })
      .addTo(map);
    new ResizeObserver(() => map.invalidateSize()).observe($('map'));
  }

  function draw(filtered, fit = false) {
    if (!map) return;
    layer.clearLayers();
    markers.clear();
    for (const s of filtered) {
      const icon = L.divIcon({
        className: visited(s) ? 'visited' : 'station',
        html: pin(s.type), iconSize: [32, 32]
      });
      const marker = L.marker(position(s), {icon, kind:s.type, title: label(s)})
        .on('click', () => choose(s));
      markers.set(s.id, marker);
    }
    if (layer.addLayers) layer.addLayers([...markers.values()]);
    else markers.forEach(marker => marker.addTo(layer));
    if (fit) map.fitBounds((filtered.length ? filtered : sites).map(position), {padding:[25,25], maxZoom:16, animate:false});
  }

  function highlight(selected) {
    for (const [id, marker] of markers) {
      marker.getElement()?.classList.toggle('chosen', selected?.id === id);
      marker.setZIndexOffset(selected?.id === id ? 1000 : 0);
    }
  }
  function focus(s) {
    map?.setView(position(s), Math.max(map.getZoom(), 17), {animate:false});
    if (map && layer.zoomToShowLayer && markers.has(s.id)) {
      layer.zoomToShowLayer(markers.get(s.id), () => highlight(s));
    }
  }
  initMap();
  return {draw, highlight, focus};
}
