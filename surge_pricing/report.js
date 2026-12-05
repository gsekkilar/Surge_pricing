const {frames, sites, events, radius, seconds} = data;
const el = id => document.getElementById(id);
const names = Object.keys(sites);
const pickups = i => events[frames[i][0]] || [];
const peak = rows => rows.reduce((best, row) => row[1] > best[1] ? row : best);
const clock = seconds => new Date(seconds * 1000).toISOString().slice(11, 19);
const price = value => value.toFixed(2) + '×';
const tone = count => count >= 5 ? '#b13c20' : count >= 2 ? '#a56a08' : '#197764';
const scrub = el('scrub');
scrub.max = frames.length - 1;
// Start at the first surge so the opening view shows the pricing decision.
let index = Math.max(0, frames.findIndex(([,rows]) => peak(rows)[2] > 1));
let selected = peak(frames[index][1])[0];
let mode = navigator.onLine ? 'streets' : 'zones';
let timer = null, map = null, overlays = [], info = null, lastLocation = null, inspected = null;
const maxVolume = Math.max(1, ...frames.map((_, i) => pickups(i).length));
const bars = frames.map((_, i) => {
  const bar = document.createElement('i');
  bar.style.height = (100 * pickups(i).length / maxVolume) + '%';
  el('bars').append(bar);
  return bar;
});

function drawDiagram(rows, batch) {
  const canvas = el('plot');
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  // Include local outliers while retaining a useful Chicago-scale view for distant custom events.
  const local = batch.filter(e => Math.abs(e.lat - 41.8855) < 0.035 && Math.abs(e.lng + 87.638) < 0.05);
  let halfWidth = 1.6, halfHeight = 1.125;
  local.forEach(e => {
    halfWidth = Math.max(halfWidth, Math.abs(e.lng + 87.638) * 82.8 + 0.12);
    halfHeight = Math.max(halfHeight, Math.abs(e.lat - 41.8855) * 111.2 + 0.12);
  });
  const scale = Math.min(w / (2 * halfWidth), h / (2 * halfHeight));
  function position(lat, lng) {
    return [w / 2 + (lng + 87.638) * 82.8 * scale, h / 2 - (lat - 41.8855) * 111.2 * scale];
  }
  ctx.fillStyle = '#edf2ed'; ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#d9e3db'; ctx.lineWidth = 1;
  for (let x = w / 2 % (scale / 4); x < w; x += scale / 4) {
    ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,h); ctx.stroke();
  }
  for (let y = h / 2 % (scale / 4); y < h; y += scale / 4) {
    ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(w,y); ctx.stroke();
  }
  rows.forEach(([name, count]) => {
    const [x,y] = position(...sites[name]);
    ctx.beginPath(); ctx.arc(x,y,radius * scale / 1000,0,2*Math.PI);
    ctx.fillStyle = tone(count)+'22'; ctx.fill();
    ctx.lineWidth = name === selected ? 3 : 1; ctx.strokeStyle = tone(count); ctx.stroke();
  });
  batch.forEach(event => {
    const [x,y] = position(event.lat,event.lng);
    ctx.beginPath(); ctx.arc(x,y,event.offset === inspected?.offset ? 8 : 4,0,2*Math.PI); ctx.fillStyle = '#193941'; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1; ctx.stroke();
  });
  rows.forEach(([name,,rate]) => {
    const [x,y] = position(...sites[name]);
    ctx.textAlign = 'center'; ctx.font = 'bold 12px system-ui';
    ctx.fillStyle = '#fff'; const label = name+' · '+price(rate);
    const width = ctx.measureText(label).width+10;
    ctx.fillRect(x-width/2,y+scale*.24,width,18); ctx.fillStyle = '#18383e';
    ctx.fillText(label,x,y+scale*.24+13);
  });
}

function choose(name) {
  pause();
  if (map && mode === 'streets') {
    const [lat,lng] = sites[name];
    map.panTo({lat,lng});
  }
  inspected = null;
  selected = name;
  render();
}
function drawGoogle(rows, batch) {
  overlays.forEach(shape => shape.setMap(null));
  overlays = [];
  info.close();
  rows.forEach(([name,count,rate]) => {
    const [lat,lng] = sites[name];
    const circle = new google.maps.Circle({map, center:{lat,lng}, radius,
      strokeColor:tone(count), fillColor:tone(count), fillOpacity:0.18,
      strokeWeight:name === selected ? 4 : 2});
    circle.addListener('click', () => choose(name));
    overlays.push(circle);
    if (name === selected) {
      info.setContent(name+' · '+price(rate)); info.setPosition({lat,lng});
      info.open({map,shouldFocus:false});
    }
  });
  batch.forEach(event => {
    overlays.push(new google.maps.Circle({map,center:{lat:event.lat,lng:event.lng},radius:event.offset === inspected?.offset ? 36 : 18,
      strokeColor:'#ffffff',strokeWeight:1,fillColor:'#163c43',fillOpacity:1,clickable:false}));
  });
}

function updateMap(rows, batch) {
  const [lat,lng] = inspected ? [inspected.lat, inspected.lng] : sites[selected];
  const location = inspected ? 'Offset '+inspected.offset : selected+' pickup center';
  const streets = mode === 'streets';
  el('streets').setAttribute('aria-pressed', streets);
  el('zones').setAttribute('aria-pressed', !streets);
  el('plot').hidden = streets;
  el('gmap').hidden = !(streets && map);
  el('streetmap').hidden = !(streets && !map);
  el('external').href = 'https://www.google.com/maps/search/?api=1&query='+lat+','+lng;
  if (!streets) {
    drawDiagram(rows,batch);
    el('mapnote').textContent = 'North up · dots are pickups · rings mark 500 m';
  } else if (map) {
    drawGoogle(rows,batch);
    if (inspected) { map.panTo({lat,lng}); info.setPosition({lat,lng}); info.setContent(location); info.open({map,shouldFocus:false}); }
    el('mapnote').textContent = 'Google Maps · pickup dots and 500 m catchments';
  } else {
    if (location !== lastLocation) {
      el('streetmap').src = 'https://maps.google.com/maps?q='+lat+','+lng+'&z=15&output=embed';
      lastLocation = location;
    }
    el('mapnote').textContent = location+' · Catchments shows the spatial calculation';
  }
}

function render() {
  const [start,rows] = frames[index], batch = pickups(index);
  scrub.value = index;
  el('time').textContent = clock(start)+' – '+clock(start+seconds)+' UTC';
  el('progress').textContent = 'Window '+(index+1)+' / '+frames.length;
  bars.forEach((bar,i) => bar.classList.toggle('active', i === index));
  const buttons = rows.map(([name,count,rate]) => {
    const button = document.createElement('button');
    button.className = 'site'; button.setAttribute('aria-pressed', selected === name);
    const text = document.createElement('div'), sub = document.createElement('span'), value = document.createElement('b');
    text.textContent = name; sub.textContent = count+' nearby pickup'+(count===1?'':'s');
    const trend = document.createElement('div');
    trend.className = 'trend';
    trend.setAttribute('aria-hidden','true');
    for (const [i,[,history]] of frames.entries()) {
      const bar = document.createElement('i');
      const historicRate = history.find(row => row[0] === name)[2];
      bar.style.height = (3 + 13 * (historicRate - 1)) + 'px';
      if (i === index) bar.className = 'now';
      trend.append(bar);
    }
    text.append(sub,trend); value.textContent = price(rate); value.style.color = tone(count); button.append(text,value);
    button.onclick = () => { choose(name); el('sitelist').children[rows.findIndex(row => row[0]===name)].focus(); };
    return button;
  });
  el('sitelist').replaceChildren(...buttons);
  const current = rows.find(row => row[0] === selected);
  el('fare').textContent = '$'+(20*current[2]).toFixed(2); el('fareplace').textContent = selected;
  el('received').textContent = batch.length+' pickups';
  el('offsets').textContent = batch.length ? 'Partition 0 · offsets '+batch[0].offset+'–'+batch[batch.length-1].offset : 'No offsets in this window';
  el('assignments').textContent = rows.reduce((n,row)=>n+row[1],0)+' matches';
  el('keys').textContent = names.length+' site keys';
  el('records').textContent = (index+1)*names.length+' rows';
  el('checks').textContent = 'This window performs '+batch.length+' × '+names.length+' = '+(batch.length*names.length)+' radius checks.';
  const body = el('events'); body.replaceChildren();
  batch.forEach(event => {
    const row = body.insertRow();
    const matches = Object.entries(event.matches).map(([name,m]) => name+' · '+m+' m');
    const inspect = document.createElement('button');
    inspect.className = 'inspect'; inspect.textContent = '#'+event.offset;
    inspect.title = 'Locate this pickup on the map';
    inspect.onclick = () => {
      pause();
      inspected = event;
      const nearest = Object.entries(event.matches).sort((a,b)=>a[1]-b[1])[0];
      if (nearest) selected = nearest[0];
      mode = navigator.onLine ? 'streets' : 'zones';
      render(); el('replay').scrollIntoView();
    };
    row.insertCell().append(inspect);
    for (const cell of [event.time.slice(11).split('+')[0],event.lat.toFixed(5)+', '+event.lng.toFixed(5),matches.join(', ') || 'Outside all sites']) row.insertCell().textContent = cell;
  });
  if (!batch.length) { const cell = body.insertRow().insertCell(); cell.colSpan=4; cell.textContent='No pickups. Three baseline prices are published.'; }
  updateMap(rows,batch);
}

function pause() { clearInterval(timer); timer=null; el('play').textContent='▶ Play replay'; }
function seek(i) {
  inspected = null;
  index = i;
  selected = peak(frames[i][1])[0];
  if (map && mode === 'streets') {
    const [lat,lng] = sites[selected];
    map.panTo({lat,lng});
  }
  render();
}
el('play').onclick = () => {
  if (timer) { pause(); return; }
  if (index === frames.length-1) seek(0);
  el('play').textContent='Ⅱ Pause';
  timer=setInterval(() => { if (index < frames.length-1) seek(index+1); if (index === frames.length-1) pause(); },1800);
};
scrub.oninput = () => { pause(); seek(Number(scrub.value)); };
el('streets').onclick = () => { mode='streets'; render(); };
el('zones').onclick = () => { mode='zones'; render(); };
window.addEventListener('resize', () => { if(mode==='zones') render(); });
window.addEventListener('offline', () => { mode='zones'; render(); });
function mapFailure() {
  map=null; mode='zones'; render(); el('connect').open=true;
  el('mapstatus').textContent='Google Maps overlays could not load. Check the key, allowed referrer and network, then reload to retry.';
}
window.gm_authFailure = mapFailure;
window.initSurgeMap = () => {
  try {
    mode='streets'; el('gmap').hidden=false;
    map=new google.maps.Map(el('gmap'),{center:{lat:41.8855,lng:-87.638},zoom:14,mapTypeControl:false,streetViewControl:false});
    info=new google.maps.InfoWindow({disableAutoPan:true});
    const bounds=new google.maps.LatLngBounds();
    Object.values(sites).forEach(([lat,lng])=>{
      const circle=new google.maps.Circle({center:{lat,lng},radius});
      bounds.union(circle.getBounds());
    });
    map.fitBounds(bounds,20);
    el('connect').open=false; el('mapstatus').textContent='Connected.';
    render();
  } catch { mapFailure(); }
};
el('keyform').onsubmit = event => {
  event.preventDefault();
  const script=document.createElement('script');
  const query=new URLSearchParams({key:el('mapkey').value.trim(),callback:'initSurgeMap',loading:'async',v:'quarterly'});
  script.src='https://maps.googleapis.com/maps/api/js?'+query; script.async=true; script.onerror=mapFailure;
  el('mapkey').value=''; el('keyform').querySelector('button').disabled=true;
  el('mapstatus').textContent='Connecting…'; document.head.append(script);
};
render();
