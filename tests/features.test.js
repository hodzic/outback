// Outback features: activity and terrain, elevation, imported tracks, navigation,
// legacy migration, PDF map overlays, GPS Map import, live location, cache sharing.
const fs = require('fs'), path = require('path');
const { hold, open, waitForecast, seedRoute, ready, view, OUT } = require('./harness');
require('./make-pdf')(OUT);
// New trip from the Trips view; it lands on the map in draw mode, so finish drawing.
const newTrip = async (page, kind) => { await view(page, 0); await page.click({ hike: '#newHike', bike: '#newBike', paddle: '#newPaddle' }[kind]); await page.waitForTimeout(500); await page.click('#doneBtn'); };
const DIABLO = [[37.870, -121.930], [37.880, -121.915], [37.882, -121.900]];
const GG = [[37.80, -122.45], [37.81, -122.42], [37.82, -122.40]];

module.exports = async (browser, url, check) => {
  const c = (n, ok, i) => check('feat', n, ok, i);

  { // hiking trip: miles, topo, elevation profile, Naismith time, wind in mph
    const { ctx, page, errors } = await open(browser, url);
    await page.goto(url); await ready(page);
    await newTrip(page, 'hike');
    c('new hike trip', await page.evaluate(() => trip.activity === 'hike' && trip.name === 'New hike'));
    c('hike uses the topo map', (await page.text('#layerBtn')) === 'Topo', await page.text('#layerBtn'));
    await seedRoute(page, DIABLO);
    await view(page, 1);
    c('hike activity selected', (await page.text('#actSel .on')) === 'Hike');
    c('terrain choices', (await page.locator('#envSel button').allInnerTexts()).join() === 'Auto,Trail,Coast');
    c('hike distances in miles', (await page.text('#dist')).endsWith(' mi'), await page.text('#dist'));
    c('hike speed 2.5 mph', (await page.text('#spd')) === '2.5 mph', await page.text('#spd'));
    await page.click('#fcBtn'); await waitForecast(page);
    c('inland hike detected as trail', await page.evaluate(() => trip.env) === 'trail');
    c('no tide cells on a trail', !(await page.isVisible('#tideV')) && !(await page.isVisible('#curV')));
    c('no swell on a hike', !(await page.isVisible('#swellV')) && !(await page.isVisible('#atSwell')));
    c('no empty box on a hike: lightning takes a slim full row', await page.evaluate(() => { const v = [...document.querySelectorAll('.read .cell')].filter(e => !e.hidden && !e.classList.contains('wide') && !e.classList.contains('slim')); return v.length % 2 === 0 && $('.cell.ltgc').classList.contains('slim'); }));
    c('elevation gain shown', /^\+[\d,]+ ft/.test(await page.text('#elevV')), await page.text('#elevV'));
    c('climb included in duration', /climb \+[\d,]+ ft/.test(await page.text('#legs')), await page.text('#legs'));
    { await page.evaluate(() => { settings.graph = 'elev'; render(); });
      const got = await page.evaluate(() => { const P = CanvasRenderingContext2D.prototype, f = P.fillText, out = [];
        P.fillText = function(t, ...a){ if (this.canvas === cv) out.push(t); return f.call(this, t, ...a); };
        try{ const r = cv.getBoundingClientRect(); cv.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + r.width / 2, clientY: r.top + 30, pointerId: 1, bubbles: true })); } finally{ P.fillText = f; }
        return { f: state.elevF, out }; });
      c('elevation graph reads elevation, distance and time at the picked spot', Math.abs(got.f - .5) < .02 && got.out.some(t => /^[\d,]+ ft · \d+\.\d mi · \d/.test(t)), got.out.join(' | '));
      c('elevation hint says to drag along the route', /elevation along the route/.test(await page.text('#chartHint')));
      // you on the profile: a blue dot while location is on near the route
      const blue = () => page.evaluate(() => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 26) < 12 && Math.abs(d[i+1] - 115) < 12 && Math.abs(d[i+2] - 232) < 12) n++; return n; });
      const before = await blue();
      await page.evaluate(() => { const r = trip.route, k = Math.floor(r.length / 2); state.pos = [r[k][0] + 1e-4, r[k][1]]; drawChart(sunTimes(trip.date, ...centroid())); });
      const after = await blue();
      await page.evaluate(() => { state.pos = [trip.route[0][0] + 1, trip.route[0][1]]; drawChart(sunTimes(trip.date, ...centroid())); });
      const far = await blue();
      await page.evaluate(() => { state.pos = null; drawChart(sunTimes(trip.date, ...centroid())); });
      c('elevation graph shows you as a blue dot near the route, not when far off it', before === 0 && after > 40 && far === 0, `${before} → ${after}, far ${far}`); }
    c('graph offers Elevation and Wind', (await page.locator('#graphSel button').allInnerTexts()).join() === 'Elevation,Wind');
    c('wind shown in mph', (await page.text('#windK')) === 'Wind · mph' && /mph/.test(await page.text('#atWind')), await page.text('#windK'));
    await page.screenshot({ path: path.join(OUT, 'feat-hike.png') });
    c('no page errors (hike)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // water temperature on paddle trips: NOAA readings that day, else the model forecast, else the latest reading
    const SF = [[37.8321, -122.4762], [37.8110, -122.4200]];
    const water = async (mock, date) => {
      const { ctx, page, errors } = await open(browser, url, {}, mock);
      await page.goto(url); await ready(page); await seedRoute(page, SF);
      if (date) await page.evaluate(d => { trip.date = d; changed(); }, date);
      await view(page, 1); await page.click('#fcBtn'); await waitForecast(page);
      const r = { v: await page.text('#waterV'), s: await page.text('#waterS'), warn: await page.evaluate(() => $('#waterV').classList.contains('warn')), shown: await page.isVisible('#waterV'), page, ctx, errors };
      return r; };
    let w = await water({}); // early in the UTC day the readings so far can round to a single value
    c('water: measured at the NOAA station on the trip day, cold warning', /^5[6-8]°(?: – 5[6-8]°)?F$/.test(w.v) && /Measured at San Francisco \(NOAA\) · cold: dress for immersion/.test(w.s) && w.warn, `${w.v} | ${w.s}`);
    const txt = await w.page.evaluate(() => planText());
    c('Share plan includes the water temperature', /Water: 5\d°(?: – 5\d°)?F; Measured at San Francisco/.test(txt), txt.split('\n').filter(l => /Water/.test(l)).join());
    await w.page.click('#actSel [data-act=hike]');
    c('no water cell on a hike', !(await w.page.isVisible('#waterV')));
    c('no page errors (water)', w.errors.length === 0, w.errors.join(' | ')); await w.ctx.close();
    const ahead = await (async () => { const d = new Date(Date.now() + 3 * 864e5); return d.toISOString().slice(0, 10); })();
    w = await water({}, ahead);
    c('water a few days ahead: the model forecast, with the latest reading', /^6[1-3]° – 6[1-3]°F$/.test(w.v) && /^Forecast \(Open-Meteo model\) · 57° at San Francisco 2 h ago$/.test(w.s) && !w.warn, `${w.v} | ${w.s}`);
    await w.ctx.close();
    w = await water({ water: 'nomodel' }, ahead);
    c('model has no data there: the latest NOAA reading', w.v === '57°F' && /^At San Francisco 2 h ago \(NOAA\) · cold/.test(w.s), `${w.v} | ${w.s}`);
    await w.ctx.close();
    w = await water({ water: 'model' });
    c('no NOAA water station nearby: the model', /^6[1-3]° – 6[1-3]°F$/.test(w.v) && w.s === 'Forecast (Open-Meteo model)', `${w.v} | ${w.s}`);
    await w.ctx.close();
    w = await water({ water: 'none' });
    c('neither: says so, and the forecast still saves', w.v === '–' && w.s === 'No reading or forecast here' && /Forecast saved/.test(await w.page.text('#toast')), `${w.v} | ${w.s} | ${await w.page.text('#toast')}`);
    await w.ctx.close(); }

  { // coastal hike gets tides but no currents; paddle water choices in the Trip view
    const { ctx, page } = await open(browser, url);
    await page.goto(url); await ready(page);
    await newTrip(page, 'hike');
    await seedRoute(page, [[37.8063, -122.4659], [37.8070, -122.4600]]);
    await view(page, 1); await page.click('#fcBtn'); await waitForecast(page);
    c('hike next to a tide station is coast', await page.evaluate(() => trip.env) === 'coast');
    c('coast shows tides', /ft$/.test(await page.text('#tideV')));
    c('coast hides currents', !(await page.isVisible('#curV')));
    await page.click('#actSel [data-act=paddle]');
    c('switching activity in place', await page.evaluate(() => trip.activity === 'paddle' && trip.env === null));
    c('paddle water choices', (await page.locator('#envSel button').allInnerTexts()).join() === 'Auto,Ocean,Bay,Slough,River,Lake');
    await page.click('#envSel [data-env=river]');
    c('river hides tides', await page.evaluate(() => trip.env === 'river' && trip.envSet) && !(await page.isVisible('#tideV')));
    await page.click('#envSel [data-env=slough]');
    c('slough shows tides and currents', await page.isVisible('#tideV') && await page.isVisible('#curV'));
    await page.click('#envSel [data-env=""]');
    c('back to auto-detect', await page.evaluate(() => trip.envSet) === false);
    await ctx.close(); }

  { // tracks come only from GPX import and can be reused
    const { ctx, page, errors } = await open(browser, url, { geolocation: { latitude: 37.80, longitude: -122.45 } });
    await page.goto(url); await ready(page); await view(page, 1);
    c('Tracks section offers Add track with no tracks yet', await page.isVisible('#addTrack') && await page.locator('#trackList .track').count() === 0);
    const t0 = Date.parse('2026-09-27T17:00:00Z');
    const pts = Array.from({ length: 12 }, (_, i) => [37.80 + i * 0.001, -122.45 + i * 0.0012]);
    fs.writeFileSync(path.join(OUT, 'watch.gpx'), `<gpx><trk><name>Watch track</name><trkseg>${pts.map((p, i) => `<trkpt lat="${p[0]}" lon="${p[1]}"><ele>3</ele><time>${new Date(t0 + i * 60000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`);
    await page.setInputFiles('#file', path.join(OUT, 'watch.gpx')); await page.waitForTimeout(600);
    c('GPX import keeps the timed track', await page.evaluate(() => trip.tracks.length === 1 && trip.tracks[0].pts.length === 12 && trip.tracks[0].pts[0][2] > 0));
    c('Trip view lists the imported track', await page.isVisible('#tracksCard') && await page.locator('#trackList [data-trackroute]').count() === 1);
    c('track label has distance and time', /in 11 min/.test(await page.text('#trackList')), await page.text('#trackList'));
    await page.click('#trackList [data-trackroute]');
    c('track becomes a route', await page.evaluate(() => trip.route.length >= 2 && trip.route.length <= 60), await page.evaluate(() => trip.route.length));
    await page.click('#sharePlan'); await page.waitForSelector('#planGpx');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#planGpx')]);
    await page.click('#sheet [data-close]');
    const gpx = fs.readFileSync(await dl.path(), 'utf8');
    c('GPX export has route and timed track', /<rte>/.test(gpx) && (gpx.match(/<trkpt/g) || []).length === 12 && /<time>/.test(gpx));
    await page.click('#trackList [data-showtrack]'); await page.waitForTimeout(600);
    c('track Map button shows it on the map', await page.evaluate(() => state.view) === 2);
    await page.click('#locBtn'); await page.waitForTimeout(400);
    for (let i = 1; i <= 4; i++){ await ctx.setGeolocation({ latitude: 37.80 + i * 0.001, longitude: -122.45 + i * 0.0012, accuracy: 8 }); await page.waitForTimeout(250); }
    c('location shown; moving records nothing', await page.locator('.me').count() === 1 && await page.evaluate(() => trip.tracks.length) === 1);
    // Add track (GPX) on a planned trip: the recording joins it, the plan stays
    await view(page, 1);
    const plan = await page.evaluate(() => { trip.route = [[37.80, -122.45], [37.81, -122.44]]; trip.date = '2026-09-27'; changed(); return JSON.stringify(trip.route); });
    const t1 = t0 + 864e5, two = `<gpx><trk><trkseg>${pts.map((p, i) => `<trkpt lat="${p[0]}" lon="${p[1] + 0.01}"><time>${new Date(t1 + i * 60000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk>`
      + `<trk><trkseg>${pts.slice(0, 5).map((p, i) => `<trkpt lat="${p[0]}" lon="${p[1]}"><time>${new Date(t1 + 36e5 + i * 60000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;
    fs.writeFileSync(path.join(OUT, 'watch2.gpx'), two);
    const n0 = await page.evaluate(() => trip.tracks.length), id0 = await page.evaluate(() => trip.id);
    await page.setInputFiles('#trackFile', path.join(OUT, 'watch2.gpx')); await page.waitForTimeout(600);
    c('Add track adds each recording in the file to this trip', await page.evaluate(n0 => trip.tracks.length === n0 + 2, n0) && await page.evaluate(() => trip.id) === id0);
    c('the plan is unchanged', await page.evaluate(() => JSON.stringify(trip.route)) === plan);
    c('a recording from another day says so', /Added 2 tracks\. Recorded .*planned for/.test(await page.text('#toast')), await page.text('#toast'));
    c('the new tracks are listed', await page.locator('#trackList .track').count() === n0 + 2);
    await page.setInputFiles('#trackFile', path.join(OUT, 'watch2.gpx')); await page.waitForTimeout(500);
    c('the same file again adds nothing', await page.evaluate(n0 => trip.tracks.length === n0 + 2, n0) && /Nothing new.*already on this trip/.test(await page.text('#toast')), await page.text('#toast'));
    // a planned route from the Trip tab goes on the end of the route; its waypoints become markers; twice adds nothing
    fs.writeFileSync(path.join(OUT, 'plan.gpx'), '<gpx><wpt lat="37.805" lon="-122.405"><name>Lunch</name></wpt><rte><rtept lat="37.81" lon="-122.44"/><rtept lat="37.8" lon="-122.4"><name>Cove</name></rtept><rtept lat="37.81" lon="-122.41"/></rte></gpx>');
    const m0 = await page.evaluate(() => trip.marks.length);
    await page.setInputFiles('#trackFile', path.join(OUT, 'plan.gpx')); await page.waitForTimeout(400);
    c('Import GPX adds a planned route to the end of this trip\'s route', await page.evaluate(() => JSON.stringify(trip.route)) === JSON.stringify([[37.80, -122.45], [37.81, -122.44], [37.8, -122.4, 'Cove'], [37.81, -122.41]]) && await page.evaluate(() => trip.id) === id0);
    c('…and its waypoints as markers', await page.evaluate(m0 => trip.marks.length === m0 + 1 && trip.marks[trip.marks.length - 1].name === 'Lunch', m0));
    c('…and says what it added', /Added 2 waypoints to the end of the route and marker Lunch/.test(await page.text('#toast')), await page.text('#toast'));
    await page.setInputFiles('#trackFile', path.join(OUT, 'plan.gpx')); await page.waitForTimeout(400);
    c('the same route again is not added twice', await page.evaluate(() => trip.route.length) === 4 && /route is already on this trip/.test(await page.text('#toast')), await page.text('#toast'));
    // several files at once on a trip with no route: tracks from each, the route from the recordings
    await page.evaluate(() => { trip.route = []; trip.tracks = []; changed(); });
    fs.writeFileSync(path.join(OUT, 'day1.gpx'), `<gpx><trk><trkseg>${pts.map((p, i) => `<trkpt lat="${p[0]}" lon="${p[1]}"><time>${new Date(t0 + i * 60000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`);
    fs.writeFileSync(path.join(OUT, 'bad.gpx.txt'), '<gpx><trk>');
    await page.setInputFiles('#trackFile', [path.join(OUT, 'watch2.gpx'), path.join(OUT, 'day1.gpx'), path.join(OUT, 'bad.gpx.txt')]); await page.waitForTimeout(600);
    c('Import GPX takes several files into this trip', await page.evaluate(() => trip.tracks.length === 3 && trip.route.length >= 2 && trip.route[0][0] === 37.8 && trip.route[0][1] === -122.45), await page.evaluate(() => JSON.stringify(trip.route.slice(0, 2))));
    c('…and names a file it could not read', /Added 3 tracks and a route of .*bad\.gpx\.txt: not a GPX file/.test(await page.text('#toast')), await page.text('#toast'));
    c('no page errors (tracks)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // clear waypoints, kayak icon, edit route
    const { ctx, page } = await open(browser, url);
    await page.goto(url); await ready(page); await seedRoute(page, GG); await view(page, 1);
    c('no out-and-back or reverse buttons', await page.locator('#outBack, #reverse').count() === 0);
    c('route card is one line plus waypoints, no buttons (besides parking)', await page.locator('#vTrip .rt button').count() === await page.locator('#parkBox button').count() && await page.isVisible('#wpDetails summary')
      && await page.evaluate(() => document.querySelector('.rline').getBoundingClientRect().height < 30));
    await view(page, 2); await page.click('#drawBtn');
    c('Clear sits in the map route editor', await page.isVisible('#drawBar #clearRoute'));
    await page.click('#clearRoute'); await page.waitForTimeout(200);
    c('clear waypoints empties the route', await page.evaluate(() => trip.route.length) === 0 && await page.locator('.wp').count() === 0);
    c('clear is disabled with no waypoints', await page.isDisabled('#clearRoute'));
    await page.click('#doneBtn'); await view(page, 1);
    c('empty route says to draw it on the map', /none yet/.test(await page.text('#dist')) && !(await page.isVisible('#dur')), await page.text('#dist'));
    await view(page, 0);
    c('paddle trips show a kayak with a double-bladed paddle', await page.locator('#tripList .trip .ic svg ellipse[transform]').count() >= 2 && await page.locator('#tripList .trip', { hasText: '🛶' }).count() === 0);
    await seedRoute(page, GG); await view(page, 1);
    await view(page, 2); await page.click('#drawBtn');
    c('route button opens draw mode', await page.evaluate(() => state.view === 2 && state.drawing));
    await page.click('#doneBtn');
    c('Done leaves draw mode', await page.evaluate(() => !state.drawing));
    await ctx.close(); }

  { // named waypoints and named markers
    const { ctx, page, errors } = await open(browser, url, { geolocation: { latitude: 37.8001, longitude: -122.4497 } });
    await page.goto(url); await ready(page); await view(page, 2); await seedRoute(page, GG);
    const key0 = await page.evaluate(() => routeKey(trip.route));
    page.promptAnswer = 'Bonita';
    await page.locator('.wp', { hasText: /^2$/ }).click(); await page.click('.leaflet-popup [data-name]'); await page.waitForTimeout(200);
    c('name a waypoint from its popup', await page.evaluate(() => trip.route[1][2]) === 'Bonita');
    c('waypoint name shown on the map', (await page.locator('.wpname').allInnerTexts()).join() === 'Bonita');
    c('naming keeps the elevation profile valid', await page.evaluate(() => routeKey(trip.route)) === key0);
    await page.click('#locBtn'); await page.waitForTimeout(700);
    c('next-waypoint line uses the name', (await page.text('#toNext')).startsWith('→ 2 Bonita'), await page.text('#toNext'));
    await hold(page, '#locBtn');
    page.promptAnswer = 'Kirby Cove';
    const mb = await page.locator('#map').boundingBox();
    await page.mouse.click(mb.x + 120, mb.y + 420, { button: 'right' }); await page.waitForTimeout(300);
    c('long-press / right-click adds a named marker', await page.evaluate(() => trip.marks.length === 1 && trip.marks[0].name === 'Kirby Cove'));
    c('marker name shown on the map', (await page.locator('.mkname').allInnerTexts()).join() === 'Kirby Cove');
    page.promptAnswer = 'Put-in';
    await page.click('#drawBtn'); await page.click('#markBtn');
    await page.mouse.click(mb.x + 200, mb.y + 500); await page.waitForTimeout(300);
    c('Marker button in draw mode adds a marker, not a waypoint', await page.evaluate(() => trip.marks.length === 2 && trip.route.length === 3));
    await page.mouse.click(mb.x + 220, mb.y + 520); await page.waitForTimeout(200);
    c('next tap adds a waypoint again', await page.evaluate(() => trip.route.length) === 4);
    await page.click('#undoBtn'); await page.click('#doneBtn');
    await view(page, 1);
    c('markers fold out in the route card, after waypoints', (await page.text('#mkSum')) === 'Markers (2)' && await page.evaluate(() => document.querySelector('#wpDetails').nextElementSibling.id === 'mkDetails' && !!document.querySelector('.rt #mkDetails')));
    await page.click('#mkSum');
    c('Trip view lists markers', (await page.locator('#markList b').allInnerTexts()).join() === 'Kirby Cove,Put-in');
    page.promptAnswer = 'Kirby Cove beach';
    await page.locator('#markList [data-mkren]').first().click(); await page.waitForTimeout(200);
    c('rename a marker', await page.evaluate(() => trip.marks[0].name) === 'Kirby Cove beach');
    await page.click('#wpDetails summary'); await page.waitForFunction(() => document.querySelectorAll('#routeTable tr').length > 0);
    c('waypoint table shows the name', /2 Bonita/.test(await page.text('#routeTable')));
    await page.click('#sharePlan'); await page.waitForSelector('#planGpx');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#planGpx')]);
    await page.click('#sheet [data-close]');
    const gpx = fs.readFileSync(await dl.path(), 'utf8');
    c('GPX export has markers and waypoint names', /<wpt [^>]+><name>Kirby Cove beach<\/name><\/wpt>/.test(gpx) && /<name>Bonita<\/name><\/rtept>/.test(gpx) && /<name>WP1<\/name>/.test(gpx));
    fs.writeFileSync(path.join(OUT, 'named.gpx'), gpx);
    await page.setInputFiles('#file', path.join(OUT, 'named.gpx')); await page.waitForTimeout(600);
    c('GPX import restores markers and names', await page.evaluate(() => trip.marks.map(m => m.name).join() === 'Kirby Cove beach,Put-in' && trip.route[1][2] === 'Bonita' && trip.route[0].length === 2));
    await page.locator('#markList [data-mkrm]').last().click(); await page.waitForTimeout(200);
    c('delete a marker', await page.evaluate(() => trip.marks.length) === 1);
    page.promptAnswer = '';
    await view(page, 2); await page.locator('.wp', { hasText: /^2$/ }).click(); await page.click('.leaflet-popup [data-name]'); await page.waitForTimeout(200);
    c('empty name clears it', await page.evaluate(() => trip.route[1].length) === 2);
    await page.locator('.wp', { hasText: /^2$/ }).click(); await page.click('.leaflet-popup [data-move]'); await page.waitForTimeout(200);
    c('Move in the popup switches on draw mode', await page.evaluate(() => state.drawing) && /Drag waypoint 2/.test(await page.text('#toast')), await page.text('#toast'));
    const before = await page.evaluate(() => trip.route[1].join());
    const wb = await page.locator('.wp', { hasText: /^2$/ }).boundingBox();
    await page.mouse.move(wb.x + 13, wb.y + 13); await page.mouse.down(); await page.mouse.move(wb.x + 70, wb.y + 50, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(300);
    c('then the waypoint can be dragged', await page.evaluate(() => trip.route[1].join()) !== before && await page.evaluate(() => trip.route.length) === 3);
    await page.click('#doneBtn');
    c('no page errors (names)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // trips saved by the old Paddle app still open
    const { ctx, page } = await open(browser, url);
    await page.goto(url); await ready(page);
    await page.evaluate(async () => {
      await idb.put('trips', { id: 'old1', name: 'Old paddle', date: '2026-09-01', route: [[37.8, -122.4], [37.81, -122.41]], water: 'tidal', waterSet: true, tide: null, current: null, data: null, fetchedAt: null, updated: 1 });
      localStorage.setItem('paddle.lastTrip', '"old1"');
      localStorage.setItem('paddle.settings', JSON.stringify({ speed: 3.5, variation: 13, layer: 'chart', gust: 15 }));
    });
    await page.reload(); await ready(page);
    c('legacy trip opens', (await page.text('#tabTrip')) === 'Old paddle');
    c('legacy tidal water -> bay', await page.evaluate(() => trip.activity === 'paddle' && trip.env === 'bay' && trip.envSet === true && Array.isArray(trip.tracks)));
    c('legacy speed setting migrated', await page.evaluate(() => settings.speedsKt.paddle) === 3.5);
    c('legacy gust warning applies to every activity', await page.evaluate(() => settings.gustKt.paddle === 15 && settings.gustKt.hike === 15 && settings.gustKt.bike === 15 && !('gust' in settings)));
    await ctx.close(); }

  { // biking: street map, surfaces, elevation, mph
    const { ctx, page, errors } = await open(browser, url);
    await page.goto(url); await ready(page);
    await newTrip(page, 'bike');
    c('new bike trip', await page.evaluate(() => trip.activity === 'bike' && trip.name === 'New bike'));
    c('bike uses the street map', (await page.text('#layerBtn')) === 'Street', await page.text('#layerBtn'));
    await seedRoute(page, DIABLO); await view(page, 1);
    c('bike activity selected', (await page.text('#actSel .on')) === 'Bike');
    c('bike surfaces, no auto-detect', (await page.locator('#envSel button').allInnerTexts()).join() === 'Road,Gravel,Mountain bike' && await page.evaluate(() => trip.env) === 'road');
    c('bike speed 10 mph', (await page.text('#spd')) === '10 mph', await page.text('#spd'));
    await page.click('#fcBtn'); await waitForecast(page);
    c('bike gets elevation, no tides', /^\+[\d,]+ ft/.test(await page.text('#elevV')) && !(await page.isVisible('#tideV')));
    c('bike climb adds 1 h per 3000 ft', await page.evaluate(() => { const es = elevStats(); return Math.abs(hoursFor(routeNm(trip.route), es.up) - (routeNm(trip.route) / settings.speedsKt.bike + es.up / 3000)) < 1e-9; }));
    await page.click('#envSel [data-env=gravel]');
    c('pick gravel', await page.evaluate(() => trip.env) === 'gravel');
    await view(page, 0);
    c('bike icon in the list', await page.locator('#tripList .trip', { hasText: 'New bike' }).locator('svg').count() === 1);
    c('no page errors (bike)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // per-activity distance unit and speed in Settings
    const { ctx, page } = await open(browser, url);
    await page.goto(url); await ready(page); await seedRoute(page, GG); await view(page, 0);
    await page.click('#vTrips details summary >> text=Settings');
    c('settings row per activity', await page.locator('#actSettings tr').count() === 3);
    c('bike gust shown in mph', await page.inputValue('[data-gust=bike]') === '17');
    c('defaults nm / mi / mi', (await page.$$eval('#actSettings select[data-unit]', ss => ss.map(s => s.value))).join() === 'nm,mi,mi');
    const nm = await page.evaluate(() => routeNm(trip.route));
    await page.selectOption('[data-unit=paddle]', 'km');
    c('paddle in km', (await page.text('#dist')) === (nm * 1.852).toFixed(1) + ' km', await page.text('#dist'));
    c('speed converts with the unit', await page.inputValue('[data-speed=paddle]') === '5.6' && (await page.text('#spd')) === '5.6 km/h', await page.inputValue('[data-speed=paddle]'));
    c('wind follows the unit', (await page.text('#windK')) === 'Wind · km/h' || (await page.text('#windV')) === '–');
    await page.fill('[data-speed=paddle]', '7.4'); await page.dispatchEvent('[data-speed=paddle]', 'change');
    c('speed saved in knots', Math.abs(await page.evaluate(() => settings.speedsKt.paddle) - 7.4 / 1.852) < 1e-9);
    await page.selectOption('[data-unit=hike]', 'km');
    c('gust warning shown in km/h', await page.inputValue('[data-gust=paddle]') === '28', await page.inputValue('[data-gust=paddle]'));
    await page.fill('[data-gust=paddle]', '37'); await page.dispatchEvent('[data-gust=paddle]', 'change');
    c('gust saved in knots, per activity', Math.abs(await page.evaluate(() => settings.gustKt.paddle) - 37 / 1.852) < 1e-9 && await page.evaluate(() => settings.gustKt.bike) === 15);
    await page.click('#tabs [data-view="1"]'); await page.waitForTimeout(400);
    c('gust limit drives the wind warning', await page.evaluate(() => gust()) === 37 / 1.852);
    await page.click('#tabs [data-view="0"]'); await page.waitForTimeout(400);
    c('other activities keep their own unit', await page.evaluate(() => settings.units.paddle === 'km' && settings.units.hike === 'km' && settings.units.bike === 'mi'));
    c('list uses each trip\'s unit', / km/.test(await page.text('#tripList')));
    await page.reload(); await ready(page);
    c('units persist', await page.evaluate(() => settings.units.paddle) === 'km' && / km$/.test(await page.text('#dist')));
    await ctx.close(); }

  { // a second unit and temperature in both: beside the first where there's room, all of it in shared text and print
    const { ctx, page, errors } = await open(browser, url);
    await page.goto(url); await ready(page); await seedRoute(page, GG); await view(page, 1);
    await page.click('#fcBtn'); await waitForecast(page);
    const nm = await page.evaluate(() => routeNm(trip.route));
    c('no second unit by default', !/\//.test(await page.text('#dist')) && !/\//.test(await page.text('#spd')) && await page.locator('#rtUnit').count() === 0);
    c('temperature defaults to °F with nm', /°F$/.test(await page.text('#tempV')) && !/°C/.test(await page.text('#tempV')), await page.text('#tempV'));
    await view(page, 0); await page.click('#vTrips details summary >> text=Settings');
    c('the second unit leaves out the first', (await page.$$eval('[data-unit2=paddle] option', o => o.map(x => x.value))).join() === ',mi,km');
    await page.selectOption('[data-unit2=paddle]', 'km'); await page.selectOption('#sTemp', 'FC');
    await view(page, 1);
    c('route distance in both units', (await page.text('#dist')) === `${nm.toFixed(1)} nm / ${(nm * 1.852).toFixed(1)} km`, await page.text('#dist'));
    c('speed in both units', (await page.text('#spd')) === '3 kt / 5.6 km/h', await page.text('#spd'));
    c('day temperatures in °F and °C', /°F \/ -?\d+(–-?\d+)?°C$/.test(await page.text('#tempV')), await page.text('#tempV'));
    c('wind keeps one unit on screen', await page.locator('#windV .u2').count() > 0 && !(await page.locator('#windV .u2').first().isVisible()));
    await page.click('#wpDetails summary'); await page.click('#rtUnit');
    c('the waypoint table switches to the second unit', /Leg km/.test(await page.text('#routeTable')), await page.text('#routeTable'));
    await page.click('#rtUnit'); c('and back', /Leg nm/.test(await page.text('#routeTable')));
    const txt = await page.evaluate(() => planText());
    c('shared text: distance and speed in both', txt.includes(`${nm.toFixed(1)} nm / ${(nm * 1.852).toFixed(1)} km`) && txt.includes('3 kt / 5.6 km/h'), txt.slice(0, 300));
    c('shared text: each leg in both', /\d\.\d\d nm \/ \d+\.\d\d km/.test(txt));
    c('shared text: wind in both', /G\d+ \w+ \/ \d+ G\d+ km\/h/.test(txt), txt);
    c('shared text: temperature in both', /°F \/ -?\d+(–-?\d+)?°C/.test(txt));
    await view(page, 0); await page.selectOption('#sTemp', 'C'); await view(page, 1);
    c('°C alone', /°C$/.test(await page.text('#tempV')) && !/°F/.test(await page.text('#tempV')), await page.text('#tempV'));
    await page.reload(); await ready(page);
    c('second unit and temperature persist', await page.evaluate(() => settings.units2.paddle === 'km' && settings.temp === 'C'));
    c('no page errors (second unit)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // rain: a graph of each hour's chance and amount when rain is likely, with the day's total; in print too
    const { ctx, page, errors } = await open(browser, url, {}, { rain: true });
    await page.goto(url); await ready(page); await seedRoute(page, GG); await view(page, 1);
    await page.click('#fcBtn'); await waitForecast(page);
    c('a Rain graph is offered', await page.locator('#graphSel [data-g=rain]').count() === 1);
    await page.click('#graphSel [data-g=rain]'); await page.waitForTimeout(200);
    c('it can be picked', await page.evaluate(() => curGraph() === 'rain' && $('#graphSel [data-g=rain]').classList.contains('on')));
    c('the day total is 9 mm (0.35 in)', await page.evaluate(() => Math.abs(rainDay().tot - 9) < 1e-6 && rainDay().top === 80), await page.evaluate(() => JSON.stringify(rainDay())));
    c('the temperature cell gives the day total', /0\.35 in in the day/.test(await page.text('#tempS')), await page.text('#tempS'));
    c('shared text gives it too', /0\.35 in in the day/.test(await page.evaluate(() => planText())));
    await page.evaluate(() => { state.tMin = 9 * 60; render(); });
    c('a dry hour says 0, not nothing', /^\d+% · 0 in$/.test(await page.text('#atRain')), await page.text('#atRain'));
    await page.evaluate(() => { state.tMin = 15 * 60; render(); });
    c('a wet hour gives its amount', /^\d+% · 0\.\d\d in\/h$/.test(await page.text('#atRain')), await page.text('#atRain'));
    c('a trace is < 0.01 in, not 0.00', await page.evaluate(() => rainAmt(0.1) === '< 0.01 in' && rainAmt(0.3) === '0.01 in'));
    c('a gust is never below its wind', await page.evaluate(() => gustFloor({ ws: [7, 8, null], wg: [5, 12, 4] }).wg.join() === '7,12,4'));
    await page.evaluate(() => { settings.temp = 'C'; render(); });
    c('millimetres with °C', /9\.0 mm in the day/.test(await page.text('#tempS')), await page.text('#tempS'));
    await page.click('#sharePlan'); await page.click('#printPlan'); await page.waitForTimeout(1200);
    c('the 1-page sheet has the rain graph', await page.locator('#printDoc canvas[data-kind=rain]').count() === 1);
    c('no page errors (rain)', errors.length === 0, errors.join(' | ')); await ctx.close(); }
  { // snow and hail: the graph says what falls, snow depth beside the water, hail hours marked
    const { ctx, page, errors } = await open(browser, url, {}, { rain: true, snow: true, hail: true });
    await page.goto(url); await ready(page); await seedRoute(page, GG); await view(page, 1);
    await page.click('#fcBtn'); await waitForecast(page);
    const rd = await page.evaluate(() => { const r = rainDay(); return { name: r.name, snow: r.snow, hail: r.hail.length }; });
    c('rain then snow is named Rain and snow', rd.name === 'Rain and snow' && (await page.text('#graphSel [data-g=rain]')) === 'Rain and snow', JSON.stringify(rd));
    c('snow depth adds up (4.41 cm of snow from 6.3 mm of water)', Math.abs(rd.snow - 4.41) < 1e-6 && rd.hail === 1, JSON.stringify(rd));
    const s = await page.text('#tempS');
    c('the Temperature cell gives water, snow and hail', /0\.35 in of water in the day, 1\.7 in of snow/.test(s) && /hail possible \d/.test(s) && /rain and snow up to/.test(s), s);
    await page.click('#graphSel [data-g=rain]'); await page.waitForTimeout(200);
    c('no page errors (snow, hail)', errors.length === 0, errors.join(' | ')); await ctx.close(); }
  { const { ctx, page } = await open(browser, url);
    await page.goto(url); await ready(page); await seedRoute(page, GG); await view(page, 1);
    await page.click('#fcBtn'); await waitForecast(page);
    c('no Rain graph on a dry day', await page.locator('#graphSel [data-g=rain]').count() === 0 && !/in the day/.test(await page.text('#tempS')));
    await ctx.close(); }

  { // Share Outback: share sheet when available, else copy the link
    const { ctx, page } = await open(browser, url, { permissions: ['geolocation', 'clipboard-read', 'clipboard-write'] });
    await page.addInitScript(() => { navigator.share = d => { window.__shared = d; return Promise.resolve(); }; });
    await page.goto(url); await ready(page); await view(page, 0);
    await page.click('#shareApp');
    const d = await page.evaluate(() => window.__shared);
    c('Share Outback opens the share sheet with the app link', d && d.title === 'Outback' && d.url === url, JSON.stringify(d));
    c('install help shows this address', (await page.locator('.appUrl').first().textContent()) === url.replace(/^https?:\/\//, '').replace(/\/$/, ''), await page.locator('.appUrl').first().textContent());
    await ctx.close(); }
  { const { ctx, page } = await open(browser, url, { permissions: ['geolocation', 'clipboard-read', 'clipboard-write'] });
    await page.addInitScript(() => { delete Navigator.prototype.share; });
    await page.goto(url); await ready(page); await view(page, 0);
    await page.click('#shareApp'); await page.waitForTimeout(200);
    c('without a share sheet the link is copied', (await page.evaluate(() => navigator.clipboard.readText())) === url && /Link copied/.test(await page.text('#toast')), await page.text('#toast'));
    await ctx.close(); }

  { // Help: its own page from the ? buttons
    const { ctx, page } = await open(browser, url);
    await page.goto(url); await ready(page); await view(page, 0);
    c('help is not on the Trips page any more', await page.evaluate(() => !document.querySelector('#vTrips .help') && document.querySelectorAll("#helpPage .help").length === 13));
    c('? button at the top of Trips and Trip', await page.evaluate(() => ['#vTrips', '#vTrip'].every(v => document.querySelector(v + ' [data-help]'))));
    for (const v of [1, 0]){
      await view(page, v); await page.locator(['#vTrips', '#vTrip'][v] + ' [data-help]').click();
      c(`? opens the help page (tab ${v})`, await page.isVisible('#helpPage') && /Install on your phone/.test(await page.text('#helpPage')));
      if (v === 1){ await page.goBack(); await page.waitForTimeout(200); c('phone back button closes help', await page.isHidden('#helpPage') && await page.evaluate(() => state.view === 1)); }
      else { await page.click('#helpClose'); await page.waitForTimeout(200); c(`Close returns to the tab (${v})`, await page.isHidden('#helpPage') && await page.evaluate(v => state.view === v, v)); }
    }
    await page.screenshot({ path: path.join(OUT, 'feat-help-btn.png') });
    await page.locator('#vTrips [data-help]').click();
    await page.screenshot({ path: path.join(OUT, 'feat-help.png') });
    c('install help is collapsed at first', !(await page.isVisible('#helpInstall ol')));
    await page.click('#helpInstall summary');
    const t = await page.text('#helpInstall');
    c('install help covers Android and iPhone', /Android \(Chrome\)/.test(t) && /Install app/.test(t) && /iPhone and iPad \(Safari\)/.test(t) && /Add to Home Screen/.test(t), t.slice(0, 80));
    c('install help comes before offline help', await page.evaluate(() => document.querySelector('#helpInstall').nextElementSibling.id === 'helpOffline'));
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    c('Escape closes help', await page.isHidden('#helpPage'));
    c('iPhone home-screen icon and name set', await page.evaluate(() => !!document.querySelector('link[rel=apple-touch-icon]') && document.querySelector('meta[name=apple-mobile-web-app-title]').content === 'Outback'));
    await ctx.close(); }

  { // offline help
    const { ctx, page } = await open(browser, url);
    await page.goto(url); await ready(page); await view(page, 0); await page.locator('#vTrips [data-help]').click();
    c('offline help is collapsed at first', !(await page.isVisible('#helpOffline ol')));
    await page.click('#helpOffline summary');
    const t = await page.text('#helpOffline');
    c('offline help explains preparing, offline and online parts', /Before you leave/.test(t) && /Works offline/.test(t) && /Needs a connection/.test(t) && /Get forecast/.test(t), t.slice(0, 80));
    c('AIS help follows offline help, collapsed', await page.evaluate(() => document.querySelector('#helpOffline').nextElementSibling.id === 'helpAis') && !(await page.isVisible('#helpAis ol')));
    await page.click('#helpAis summary');
    const a = await page.text('#helpAis');
    c('AIS help explains the key, the map and the limits', /aisstream\.io/.test(a) && /API Keys/.test(a) && /demo/.test(a) && /0\.5 nm/.test(a) && /lookout/.test(a), a.slice(0, 80));
    c('forecast sources come just before radar and satellite, collapsed', await page.evaluate(() => document.querySelector('#helpForecast').nextElementSibling.id === 'helpWeather') && !(await page.isVisible('#helpForecast ul')));
    await page.click('#helpForecast summary');
    const f = await page.text('#helpForecast');
    c('forecast help names each source', /Open-Meteo/.test(f) && /NOAA CO-OPS/.test(f) && /National Weather Service/.test(f) && /Open-Meteo Marine/.test(f) && /on the phone/.test(f), f.slice(0, 80));
    await ctx.close(); }

  { // settings live in the Trips view
    const { ctx, page } = await open(browser, url);
    await page.goto(url); await ready(page); await view(page, 0);
    await page.click('#vTrips details summary >> text=Settings');
    await page.fill('#sVar', '14'); await page.dispatchEvent('#sVar', 'change');
    c('settings saved', await page.evaluate(() => settings.variation === 14));
    await ctx.close(); }

  { // Share plan (text for a forum, plus GPX) and the printable trip sheet
    const { ctx, page, errors } = await open(browser, url, { permissions: ['geolocation', 'clipboard-read', 'clipboard-write'] });
    await page.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
    await page.goto(url); await ready(page); await view(page, 2);
    await seedRoute(page, [[37.8321, -122.4762, 'Horseshoe Cove'], [37.8270, -122.4400], [37.8110, -122.4200, 'Aquatic Park']]);
    await page.evaluate(() => { trip.marks.push({ id: 'k1', lat: 37.826, lng: -122.4228, name: 'Alcatraz' }); trip.name = 'Club paddle'; changed(); });
    await view(page, 1);
    await page.click('#sharePlan'); await page.waitForSelector('#planTxt');
    let t = await page.inputValue('#planTxt');
    c('plan text without a forecast: name, day, start, route, waypoints, markers, app link', /^Club paddle\nPaddle · .*start 9:00 AM/.test(t) && /Route: [\d.]+ nm/.test(t) && /1 Horseshoe Cove  37\.83210, -122\.47620  leave 9:00 AM/.test(t)
      && /3 Aquatic Park  37\.81100, -122\.42000  [\d.]+ nm, \d+:\d\d [AP]M/.test(t) && !/^2  37\.82700/m.test(t) && /1 unnamed left out; the GPX file has all 3/.test(t) && /Alcatraz  37\.82600, -122\.42280/.test(t) && /google\.com\/maps\/search\/\?api=1&query=37\.83210,-122\.47620/.test(t)
      && /Planned with Outback: http/.test(t) && !/Forecast for the day/.test(t), t);
    await page.click('#sheet [data-close]');
    await page.click('#fcBtn'); await waitForecast(page);
    await page.click('#sharePlan'); await page.waitForSelector('#planTxt'); t = await page.inputValue('#planTxt');
    c('plan text includes the day forecast', /Forecast for the day \(as of/.test(t) && /Tide · San Francisco: [\d.]+ – [\d.]+ ft; \d+:\d\d[ap] (Low|High)/.test(t) && /Wind · kt: AM \d+ G\d+ \w+; PM/.test(t) && /Sun: Rise \d/.test(t), t);
    await page.waitForSelector('#planPrev:not([hidden])', { timeout: 10000 });
    const img = await page.evaluate(async () => { const b = planImg; const bm = await createImageBitmap(b); return { type: b.type, name: b.name, w: bm.width, h: bm.height, data: [...new Uint8Array(await b.arrayBuffer())] }; });
    require('fs').writeFileSync(require('path').join(OUT, 'feat-route.png'), Buffer.from(img.data));
    c('Share plan makes a route map image', img.type === 'image/png' && /^Club-paddle_.*\.png$/.test(img.name) && img.w === 1200 && img.h === 800 && await page.isEnabled('#planCopyImg'), `${img.name} ${img.w}x${img.h}`);
    await page.click('#planCopyImg'); await page.waitForTimeout(300);
    c('Copy image puts the PNG on the clipboard', await page.evaluate(async () => { const [it] = await navigator.clipboard.read(); return it.types.includes('image/png') && (await it.getType('image/png')).size > 1000; })
      && /image copied/.test(await page.text('#toast')), await page.text('#toast'));
    c('no Share… or separate image button', !(await page.$('#planShare')) && !(await page.$('#planImg')) && await page.isVisible('#sheet #printPlan'));
    await page.click('#planCopy'); await page.waitForTimeout(150);
    c('Copy text puts the plan on the clipboard', (await page.evaluate(() => navigator.clipboard.readText())) === t && /copied/.test(await page.text('#toast')));
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('#planGpx')]);
    c('saving a file says so', new RegExp('saved Club-paddle_.*\\.gpx to your downloads', 'i').test(await page.text('#toast')), await page.text('#toast'));
    c('GPX file from the share sheet', dl && /^Club-paddle_\d{4}-\d\d-\d\d\.gpx$/.test(dl.suggestedFilename()), dl && dl.suggestedFilename());
    const [jl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('#planJson')]);
    c('Outback trip file from the share sheet', jl && /^Club-paddle_.*\.json$/.test(jl.suggestedFilename()) && /markers, for map/.test(await page.text('#sheet')), jl && jl.suggestedFilename());
    await page.evaluate(() => { window.__sh = []; navigator.canShare = d => d.files.every(f => f.type === 'text/plain'); navigator.share = async d => { __sh.push(d.files.map(f => f.name + '|' + f.type)); }; });
    await page.click('#planGpx'); await page.waitForTimeout(200);
    c('GPX goes to the share sheet, as plain text where the phone turns down GPX', await page.evaluate(() => __sh.length === 1 && /\.gpx\|text\/plain$/.test(__sh[0][0])) && /^Done: .*\.gpx/.test(await page.text('#toast')),
      await page.evaluate(() => JSON.stringify(__sh)));
    await page.evaluate(() => { __sh = []; let n = 0; navigator.canShare = () => true;
      navigator.share = async d => { if (!n++) throw new DOMException('no tap', 'NotAllowedError'); __sh.push(d.files.map(f => f.name)); }; });
    await page.click('#planJson'); await page.waitForSelector('#shareReady');
    await page.click('#shareReady'); await page.waitForTimeout(200);
    c('permission ran out: Ready to share, one more tap shares it', await page.evaluate(() => __sh.length === 1 && /\.json$/.test(__sh[0][0])) && /^Done/.test(await page.text('#toast')), await page.evaluate(() => JSON.stringify(__sh)));
    await page.click('#sharePlan'); await page.waitForSelector('#planJson');
    await page.evaluate(() => { __sh = []; navigator.share = async d => { if (d.files[0].type === 'application/json') throw new DOMException('refused', 'DataError'); __sh.push(d.files.map(f => f.name + '|' + f.type)); }; });
    await page.click('#planJson'); await page.waitForSelector('#shareReady');
    await page.click('#shareReady'); await page.waitForTimeout(200);
    c('a form the phone refuses at share time: one more tap shares the next form', await page.evaluate(() => __sh.length === 1 && /\.json\|application\/octet-stream$/.test(__sh[0][0])), await page.evaluate(() => JSON.stringify(__sh)));
    await page.click('#sharePlan'); await page.waitForSelector('#planJson');
    await page.evaluate(() => { navigator.share = async () => { throw new DOMException('nope', 'DataError'); }; });
    await page.click('#planJson');
    const taps = []; for (let i = 0; i < 4; i++){ await page.waitForSelector('#shareReady', { state: 'visible', timeout: 2000 }).catch(() => {}); if (!await page.isVisible('#shareReady')) break; taps.push(await page.evaluate(() => pendingShare?.from)); await page.click('#shareReady'); await page.waitForTimeout(150); }
    c('every form refused: saved, and the message says why', taps.join() === '1,2' && /Could not share \(DataError: nope\); saved .*\.json/.test(await page.text('#toast')), await page.text('#toast'));
    await page.evaluate(() => { delete navigator.canShare; delete navigator.share; });
    await page.click('#sharePlan'); await page.waitForSelector('#planJson');
    c('no separate export buttons on the Trip tab', !(await page.$('#exportGpx')) && !(await page.$('#exportJson')));
    await page.click('#sheet [data-close]');
    const keep = await page.evaluate(() => { const k = { r: trip.route, m: trip.marks }; trip.route = []; trip.marks = []; return k; });
    await page.click('#sharePlan'); await page.waitForSelector('#planJson');
    c('no GPX button with nothing to put in it', !(await page.$('#planGpx')));
    await page.click('#sheet [data-close]');
    await page.evaluate(k => { trip.route = k.r; trip.marks = k.m; }, keep);
    if (!await page.isVisible('#sheet #printPlan')) await page.click('#sharePlan'); await page.click('#printPlan'); await page.waitForTimeout(1200);
    c('Print opens a preview with title, map, waypoints, forecast and graphs', await page.isVisible('#printView') && /Club paddle/.test(await page.text('#printDoc h1'))
      && await page.locator('#pMap .leaflet-tile').count() > 0 && await page.locator('#pMap .wp').count() === 3
      && /Tide · San Francisco/.test(await page.text('#printDoc .pfc')) && await page.locator('#printDoc canvas[data-kind]').count() === 2);
    c('no overlay on the printed map when none is on', await page.locator('#pMap .leaflet-image-layer').count() === 0);
    { // an overlay PDF map that's on prints too
      await page.click('#pClose'); await page.waitForTimeout(200);
      await page.evaluate(() => { const c = document.createElement('canvas'); c.width = c.height = 8; c.getContext('2d').fillRect(0, 0, 8, 8);
        const o = L.imageOverlay.rotated(c.toDataURL(), L.latLng(37.84, -122.48), L.latLng(37.84, -122.40), L.latLng(37.79, -122.48), { opacity: .6 }).addTo(map); shownMaps.set('t', { layer: o, url: '' }); });
      if (!await page.isVisible('#sheet #printPlan')) await page.click('#sharePlan'); await page.click('#printPlan'); await page.waitForTimeout(800);
      const im = await page.evaluate(() => { const d = document.querySelector('#pMap div.leaflet-image-layer'), e = d?.querySelector('img'); return e && { op: d.style.opacity, src: e.src.slice(0, 14) }; });
      c('overlay PDF map that is on is printed on the map, at its opacity', im && im.op === '0.6' && im.src === 'data:image/png', JSON.stringify(im));
      await page.evaluate(() => { map.removeLayer(shownMaps.get('t').layer); shownMaps.delete('t'); }); }
    c('graphs drawn sharp for paper', await page.evaluate(() => [...document.querySelectorAll('#printDoc canvas[data-kind]')].every(c => c.width >= c.clientWidth * 3 - 1)));
    await page.click('#pPrint');
    c('Print button prints', await page.evaluate(() => window.__printed === 1));
    c('PDF named after the trip', await page.evaluate(() => document.title) === await page.evaluate(() => fileName('pdf').slice(0, -4)) && /^Club-paddle_\d{4}-\d\d-\d\d$/.test(await page.evaluate(() => document.title)), await page.evaluate(() => document.title));
    await page.emulateMedia({ media: 'print' });
    const pdf = await page.pdf({ format: 'Letter' });
    fs.writeFileSync(path.join(OUT, 'feat-print.pdf'), pdf);
    c('trip sheet fits on one Letter page', (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 1);
    await page.emulateMedia({ media: 'screen' });
    await page.goBack(); await page.waitForTimeout(200);
    c('back closes the print preview, back to Share or print', await page.isHidden('#printView') && await page.evaluate(() => state.view === 1 && !pMap && sheet.open && !!planImg && document.title === 'Outback')
      && await page.isEnabled('#planCopyImg'));
    { // page 2: the full-page deck map, PDF only
      c('deck map is an option, off at first', await page.isVisible('#sheetDeck') && !await page.isChecked('#sheetDeck'));
      await page.check('#sheetDeck'); await page.click('#printPlan'); await page.waitForTimeout(1500);
      const dk = await page.evaluate(() => ({ saved: settings.sheetDeck, wp: document.querySelectorAll('#pDeck .wp').length, tiles: document.querySelectorAll('#pDeck .leaflet-tile').length,
        names: [...document.querySelectorAll('#pDeck .wpname')].map(e => e.textContent), legs: [...document.querySelectorAll('#pDeck .leg')].map(e => e.textContent),
        long: legsOf().filter((g, i, a) => i && (g.at - a[i - 1].at) / 6e4 - a[i - 1].stop >= 5).length }));
      c('deck map: route, start and finish with arrival times, legs over 5 min with distance, bearing and time', dk.saved && dk.wp === 3 && dk.tiles > 0
        && /^Horseshoe Cove · \d+:\d\d/.test(dk.names[0]) && /^\d+:\d\d/.test(dk.names[1]) && /^Aquatic Park · \d/.test(dk.names.at(-1)) && dk.names.length === 3 && dk.legs.length === dk.long && dk.long > 0
        && dk.legs.every(t => /\d\.\d\d nm · \d+°M? · \d+ (min|h)/.test(t)), JSON.stringify(dk));
      await page.emulateMedia({ media: 'print' });
      const pdf2 = await page.pdf({ format: 'Letter' }); fs.writeFileSync(path.join(OUT, 'feat-deck.pdf'), pdf2);
      c('with the deck map: two Letter pages', (pdf2.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 2);
      await page.emulateMedia({ media: 'screen' });
      await page.click('#pClose'); await page.waitForTimeout(300);
      await page.click('#sheetImg'); await page.waitForTimeout(500);
      c('not in the image', await page.locator('#pDeck').count() === 0);
      await page.click('#pClose'); await page.waitForTimeout(300);
      // its own map and black and white
      await page.selectOption('#sheetLayer', 'topo'); await page.check('#sheetBw'); await page.click('#printPlan'); await page.waitForTimeout(1500);
      const bw = await page.evaluate(() => { const lines = []; pMap.eachLayer(l => l instanceof L.Polyline && lines.push(l.options.color)); const t = document.querySelector('#pDeck .leaflet-tile');
        return { layer: settings.layer, saved: settings.sheetLayer, topo: /nationalmap/.test(document.querySelector('#pMap .leaflet-tile')?.src) && /nationalmap/.test(t?.src),
          filt: getComputedStyle(document.querySelector('#pMap .leaflet-tile-pane')).filter, wp: getComputedStyle(document.querySelector('#pDeck .wp')).borderTopColor, lines: lines.join() }; });
      c('print map: its own choice, the screen map unchanged', bw.topo && bw.saved === 'topo' && bw.layer !== 'topo', JSON.stringify(bw));
      const ink = await page.evaluate(() => [...document.querySelectorAll('#printDoc canvas[data-kind]')].map(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 40 && Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 24) n++; return n; }));
      c('B&W: graphs in black and gray only', ink.length === 2 && ink.every(n => n === 0), JSON.stringify(ink));
      c('B&W: pale gray map, black route on a white edge, black waypoints', /grayscale\(1\)/.test(bw.filt) && bw.lines === '#fff,#000' && bw.wp === 'rgb(0, 0, 0)', JSON.stringify(bw));
      await page.emulateMedia({ media: 'print' });
      const pdf3 = await page.pdf({ format: 'Letter' }); fs.writeFileSync(path.join(OUT, 'feat-bw.pdf'), pdf3);
      c('B&W with the deck map: still two pages', (pdf3.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 2);
      await page.emulateMedia({ media: 'screen' });
      await page.click('#pClose'); await page.waitForTimeout(300);
      await page.selectOption('#sheetLayer', ''); await page.uncheck('#sheetBw');
      c('print map by default: best for the trip, Chart for a tidal paddle, Topo for a hike', await page.evaluate(() => { const a = trip.activity, r = [printLayer()];
        trip.activity = 'hike'; r.push(printLayer()); settings.sheetLayer = 'screen'; r.push(printLayer() === settings.layer); settings.sheetLayer = ''; trip.activity = a; return r.join(); }) === 'chart,topo,true');
      await page.uncheck('#sheetDeck'); await page.click('#printPlan'); await page.waitForTimeout(500);
      c('unticked: one page again', await page.locator('#pDeck').count() === 0 && await page.evaluate(() => !dMap && settings.sheetDeck === false));
      await page.click('#pClose'); await page.waitForTimeout(300); }
    // no waypoint table: the map labels the start, finish, named and stop waypoints with their planned arrival
    await page.evaluate(() => { const r = []; for (let i = 0; i < 16; i++) r.push([37.80 + i * .004, -122.45 + (i % 2) * .006]);
      r[5] = [...r[5].slice(0, 2), 'Angel Island']; r[9] = [...r[9].slice(0, 2), '', 30]; trip.route = r; changed(); });
    if (!await page.isVisible('#sheet #printPlan')) await page.click('#sharePlan'); await page.click('#printPlan'); await page.waitForTimeout(1200);
    const labs = await page.evaluate(() => [...document.querySelectorAll('#pMap .wpname')].map(e => e.textContent).sort((a, b) => /^Start/.test(b) - /^Start/.test(a) || /^Finish/.test(a) - /^Finish/.test(b) || /^\d/.test(a) - /^\d/.test(b)));
    c('no waypoint table or named-only toggle', await page.locator('#printDoc table').count() === 0 && !(await page.$('#pNamed')));
    c('printed map labels start, finish, named and stops with arrival times', labs.length === 4 && /^Start · \d+:\d\d/.test(labs[0]) && /^Angel Island · \d+:\d\d/.test(labs[1])
      && /^\d+:\d\d [AP]M · ⏸ 30 min$/.test(labs[2]) && /^Finish · \d+:\d\d/.test(labs[3]), labs.join(' | '));
    await page.emulateMedia({ media: 'print' });
    c('long route sheet fits on one page', ((await page.pdf({ format: 'Letter' })).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 1);
    await page.emulateMedia({ media: 'screen' });
    await page.click('#pClose'); await page.waitForTimeout(200);
    { // a crowded sheet (every waypoint named, parking, markers, ☀ large print) still fits one page, scaled down if it must
      const keep = await page.evaluate(() => { const k = { r: trip.route, p: trip.parking, m: trip.marks }; trip.route = trip.route.map((p, i) => [p[0], p[1], `Spot number ${i + 1}`, i % 3 ? 0 : 20]);
        trip.parking = { lat: 37.79, lng: -122.46, name: 'A parking lot with a long name', note: 'Free, two hour limit, busy on weekends' }; trip.marks = [{ lat: 37.83, lng: -122.44, name: 'Alcatraz' }]; settings.sheetSun = true; changed(); return k; });
      if (!await page.isVisible('#sheet #printPlan')) await page.click('#sharePlan'); await page.click('#printPlan'); await page.waitForTimeout(1200);
      await page.emulateMedia({ media: 'print' });
      c('crowded ☀ sheet fits on one page', ((await page.pdf({ format: 'Letter' })).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 1);
      await page.emulateMedia({ media: 'screen' });
      await page.click('#pClose'); await page.waitForTimeout(200);
      // a round trip: one label with the start and finish times
      await page.evaluate(k => { trip.route = [[37.80, -122.45, 'Marina'], [37.82, -122.42, 'Island', 30], [37.8003, -122.4502, 'Marina']]; trip.parking = k.p; trip.marks = k.m; settings.sheetSun = false; changed(); }, keep);
      if (!await page.isVisible('#sheet #printPlan')) await page.click('#sharePlan'); await page.click('#printPlan'); await page.waitForTimeout(1200);
      const rt = await page.evaluate(() => [...document.querySelectorAll('#pMap .wpname')].map(e => e.textContent));
      c('round trip: one label with both times', rt.length === 2 && /^Marina · \d+:\d\d [AP]M → \d+:\d\d [AP]M$/.test(rt[0]) && /^Island · /.test(rt[1]), rt.join(' | '));
      await page.click('#pClose'); await page.waitForTimeout(200);
      await page.evaluate(k => { trip.route = k.r; changed(); }, keep); }
    c('no page errors (share, print)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // Restrooms: 🚻 shows OpenStreetMap toilets in view, with details and directions; kept for offline
    const { ctx, page, errors } = await open(browser, url);
    await page.goto(url); await ready(page); await view(page, 2);
    await page.evaluate(() => map.setView([37.82, -122.45], 13, { animate: false })); await page.waitForTimeout(300);
    c('🚻 button on the map, off at first', await page.isVisible('#wcBtn') && !(await page.evaluate(() => settings.toilets)) && await page.locator('.poi.wc').count() === 0);
    await page.click('#wcBtn'); await page.waitForFunction(() => document.querySelectorAll('.poi.wc').length === 2, null, { timeout: 5000 }).catch(() => {});
    c('🚻 shows restrooms from OpenStreetMap (nodes and areas)', await page.locator('.poi.wc').count() === 2 && ctx.toiletHits === 1, ctx.toiletHits);
    await page.locator('.poi.wc').first().click(); await page.waitForTimeout(300);
    const pop = await page.text('.leaflet-popup-content');
    c('restroom details: name, free, flush, hours, wheelchair, directions', /Horseshoe Cove restroom/.test(pop) && /Free/.test(pop) && /Flush/.test(pop) && /Open 24\/7/.test(pop) && /Wheelchair accessible/.test(pop)
      && await page.locator('.leaflet-popup-content a[href^="https://www.google.com/maps/dir/?api=1&destination=37.8326,-122.4766"]').count() === 1, pop);
    await page.evaluate(() => map.closePopup());
    await page.locator('.poi.wc').nth(1).click(); await page.waitForTimeout(300);
    c('customers-only vault toilet labelled', /Customers only/.test(await page.text('.leaflet-popup-content')) && /Vault or pit toilet/.test(await page.text('.leaflet-popup-content')));
    await page.evaluate(() => { map.closePopup(); map.panBy([40, 0], { animate: false }); }); await page.waitForTimeout(1200);
    c('panning within fetched cells does not ask again', ctx.toiletHits === 1, ctx.toiletHits);
    await page.screenshot({ path: path.join(OUT, 'feat-restrooms.png') });
    // later, with OpenStreetMap out of reach: the saved restrooms still show
    await page.route(/overpass/, r => r.abort()); const hits = ctx.toiletHits;
    await page.reload(); await ready(page); await view(page, 2);
    await page.evaluate(() => map.setView([37.82, -122.45], 13, { animate: false })); await page.waitForTimeout(1800);
    c('restrooms remembered and shown without OpenStreetMap', await page.locator('.poi.wc').count() === 2 && await page.evaluate(() => settings.toilets) && ctx.toiletHits === hits);
    await page.unroute(/overpass/);
    await page.evaluate(() => map.setView([37.5, -122.0], 8, { animate: false })); await page.waitForTimeout(1200);
    c('zoomed far out: asks to zoom in instead of fetching a huge area', /Zoom in to see restrooms/.test(await page.text('#toast')) && ctx.toiletHits === 1, await page.text('#toast'));
    // parking: P shows lots with fees, hours, capacity and directions
    await page.evaluate(() => map.setView([37.82, -122.45], 13, { animate: false })); await page.waitForTimeout(300);
    c('P button on the map, off at first', await page.isVisible('#pkBtn') && await page.locator('.poi.pk').count() === 0);
    await page.click('#pkBtn'); await page.waitForFunction(() => document.querySelectorAll('.poi.pk').length === 2, null, { timeout: 5000 }).catch(() => {});
    c('P shows parking from OpenStreetMap', await page.locator('.poi.pk').count() === 2 && ctx.parkingHits === 1 && /Parking © OpenStreetMap/.test(await page.text('.leaflet-control-attribution')));
    const openPk = i => page.evaluate(i => POI.parking.layer.getLayers().find(m => m.getLatLng().lat === [37.8331, 37.8065][i]).openPopup(), i);
    await openPk(0); await page.waitForTimeout(300);
    let pp = await page.text('.leaflet-popup-content');
    c('parking details: name, operator, fee with charge, hours, spaces, directions', /Horseshoe Cove lot/.test(pp) && /National Park Service/.test(pp) && /Fee: \$5\/day/.test(pp) && /Hours: 05:00-22:00/.test(pp) && /40 spaces/.test(pp)
      && await page.locator('.leaflet-popup-content a[href*="destination=37.8331,-122.4772"]').count() === 1, pp);
    await page.evaluate(() => map.closePopup()); await openPk(1); await page.waitForTimeout(300); pp = await page.text('.leaflet-popup-content');
    c('free customers-only parking with a time limit, greyed', /Free/.test(pp) && /Customers only/.test(pp) && /Max stay 2 hours/.test(pp) && await page.locator('.poi.pk.closed').count() === 1, pp);
    await page.evaluate(() => map.closePopup());
    await page.click('#pkBtn'); await page.waitForTimeout(200);
    c('P again hides parking', await page.locator('.poi.pk').count() === 0 && !(await page.evaluate(() => settings.parking)));
    await page.click('#wcBtn'); await page.waitForTimeout(200);
    c('🚻 again hides restrooms', await page.locator('.poi.wc').count() === 0 && !(await page.evaluate(() => settings.toilets)));
    c('no page errors (restrooms)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // Trip parking: nearest OSM lots to the route start, Park here from a popup, set by hand; Drive there; in Share and Print
    const { ctx, page, errors } = await open(browser, url, { permissions: ['geolocation', 'clipboard-read', 'clipboard-write'] });
    await page.goto(url); await ready(page);
    await seedRoute(page, [[37.8320, -122.4760], [37.8250, -122.4600], [37.8150, -122.4500]]);
    await view(page, 1);
    c('Parking row on the Trip tab, none set', /Parking/.test(await page.text('#parkBox')) && await page.isVisible('[data-pk="find"]') && await page.evaluate(() => trip.parking === null));
    await page.click('[data-pk="find"]'); await page.waitForSelector('#parkList', { timeout: 5000 }).catch(() => {});
    const list = await page.text('#parkList');
    c('Find nearby lists public lots near the start, with distance and fee; not customers-only', /Horseshoe Cove lot/.test(list) && /m from the start/.test(list) && /Fee: \$5\/day/.test(list) && /40 spaces/.test(list) && !/Max stay/.test(list) && ctx.parkingHits === 1, list);
    await page.click('[data-pkuse="0"]'); await page.waitForTimeout(300);
    const pk = await page.evaluate(() => trip.parking);
    c('Use saves the lot with the trip', pk && pk.name === 'Horseshoe Cove lot' && pk.lat === 37.8331 && pk.lng === -122.4772 && /\$5\/day/.test(pk.note), JSON.stringify(pk));
    c('Trip tab shows the parking and the walk to the start', /Parking: Horseshoe Cove lot/.test(await page.text('#parkBox')) && /\d+ m to the start/.test(await page.text('#parkBox')), await page.text('#parkBox'));
    const href = await page.getAttribute('#driveBtn', 'href');
    c('Drive there opens Google Maps driving directions (Android, desktop)', href === 'https://www.google.com/maps/dir/?api=1&destination=37.833100,-122.477200&travelmode=driving' && await page.getAttribute('#driveBtn', 'target') === '_blank', href);
    c('parking shown on the map with a dashed line to the start', await page.locator('.poi.pk.mine').count() === 1 && await page.evaluate(() => parkLayer.getLayers().length === 2));
    const txt = await page.evaluate(() => planText());
    c('Share plan includes the parking and its driving link', /Parking: Horseshoe Cove lot \(Fee: \$5\/day/.test(txt) && /Driving directions: https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=37\.833100,-122\.477200&travelmode=driving/.test(txt), txt);
    if (!await page.isVisible('#sheet #printPlan')) await page.click('#sharePlan'); await page.click('#printPlan'); await page.waitForTimeout(800);
    c('Print shows the parking line and its P on the map', /Parking: Horseshoe Cove lot/.test(await page.text('#printDoc')) && await page.locator('#pMap .poi.pk.mine').count() === 1);
    await page.click('#pClose'); await page.waitForTimeout(300);
    c('Close returns to Share or print', await page.isHidden('#printView') && await page.isVisible('#sheet #printPlan'));
    await page.click('#sheetImg');
    c('Image opens the sheet as an image, remembered', await page.evaluate(() => settings.sheetPng === true));
    c('as an image: Copy image, ready once made', await page.text('#pPrint') === 'Copy image');
    await page.waitForFunction(() => !document.querySelector('#pPrint').disabled && sheetPng, null, { timeout: 20000 }).catch(() => {});
    await page.click('#pPrint'); await page.waitForTimeout(300);
    const cp = await page.evaluate(async () => { const [it] = await navigator.clipboard.read(); const b = await it.getType('image/png'); return [...new Uint8Array(await b.arrayBuffer())]; }).catch(() => null);
    const pb = cp && Buffer.from(cp);
    c('1-page sheet copied, Small by default: fits a spreadsheet', pb && pb.readUInt32BE(16) > 740 && pb.readUInt32BE(16) < 820 && /sheet copied/.test(await page.text('#toast')),
      pb ? `${pb.readUInt32BE(16)}x${pb.readUInt32BE(20)} ${await page.text('#toast')}` : await page.text('#toast'));
    c('graphs back to paper-sharp after the image', await page.evaluate(() => [...document.querySelectorAll('#printDoc canvas[data-kind]')].every(c => c.width >= c.clientWidth * 3 - 1)));
    await page.click('#pClose'); await page.waitForTimeout(300);
    await page.selectOption('#sheetScale', '3'); await page.click('#sheetImg');
    await page.waitForFunction(() => !document.querySelector('#pPrint').disabled && sheetPng, null, { timeout: 20000 }).catch(() => {});
    const lg = await page.evaluate(async () => { const b = new Uint8Array(await sheetPng.arrayBuffer()); return [new DataView(b.buffer).getUint32(16), settings.sheetScale]; });
    c('Large: sharp enough to print, remembered', lg[0] > 2200 && lg[1] === 3, JSON.stringify(lg));
    await page.click('#pPrint'); await page.waitForTimeout(300);
    const cl = await page.evaluate(async () => { const [it] = await navigator.clipboard.read(); return [...new Uint8Array(await (await it.getType('image/png')).arrayBuffer())]; }).catch(() => null);
    if (cl) fs.writeFileSync(path.join(OUT, 'feat-sheet.png'), Buffer.from(cl));
    await page.click('#pClose'); await page.waitForTimeout(300); await page.selectOption('#sheetScale', '1'); await page.click('#sheetImg'); await page.waitForTimeout(300);
    await page.click('#pClose'); await page.waitForTimeout(300);
    await page.click('#printPlan'); await page.waitForTimeout(500);
    c('PDF: back to Print', await page.text('#pPrint') === 'Print' && await page.isEnabled('#pPrint'));
    await page.click('#pClose'); await page.waitForTimeout(300);
    await page.check('#sheetSun'); await page.click('#printPlan'); await page.waitForTimeout(1200);
    const sunSheet = await page.evaluate(() => ({ on: document.querySelector('#printDoc').classList.contains('sun'), td: parseFloat(getComputedStyle(document.querySelector('#printDoc')).fontSize),
      g: (c => c ? c.width / c.clientWidth : 3)(document.querySelector('#printDoc canvas[data-kind]')), saved: settings.sheetSun }));
    c('☀ large print: bigger, bolder sheet, still sharp graphs', sunSheet.on && sunSheet.td >= 14 && sunSheet.g >= 2.99 && sunSheet.saved, JSON.stringify(sunSheet));
    await page.emulateMedia({ media: 'print' });
    c('☀ large print sheet still fits on one page', ((await page.pdf({ format: 'Letter' })).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length === 1);
    await page.emulateMedia({ media: 'screen' });
    await page.click('#pClose'); await page.waitForTimeout(300); await page.uncheck('#sheetSun');
    await page.click('#sheet [data-close]');
    // Park here from a P popup
    await view(page, 2); await page.evaluate(() => { settings.parking = true; poiState(POI.parking); poiRefresh(POI.parking); map.setView([37.82, -122.44], 13, { animate: false }); });
    await page.waitForTimeout(800);
    await page.evaluate(() => POI.parking.layer.getLayers().find(m => m.getLatLng().lat === 37.8065).openPopup()); await page.waitForTimeout(200);
    await page.click('.leaflet-popup-content a[data-park]'); await page.waitForTimeout(300);
    c('Park here in a P popup sets the trip parking', await page.evaluate(() => trip.parking.lat === 37.8065 && trip.parking.name === 'Parking' && /Free/.test(trip.parking.note)), JSON.stringify(await page.evaluate(() => trip.parking)));
    // set by hand
    await view(page, 1); await page.click('[data-pk="find"]'); await page.waitForSelector('#parkList'); await page.click('#parkList [data-pk="set"]'); await page.waitForTimeout(500);
    page.promptAnswer = 'Dirt pullout';
    await page.evaluate(() => map.fire('click', { latlng: L.latLng(37.8300, -122.4700) })); await page.waitForTimeout(300);
    c('Set on map: tap the spot and name it', await page.evaluate(() => trip.parking.name === 'Dirt pullout' && trip.parking.lat === 37.83 && !trip.parking.note));
    page.promptAnswer = undefined;
    await page.evaluate(() => { const p = trip.parking; parkLayer.getLayers().find(l => l.getIcon).openPopup(); });
    await page.click('.leaflet-popup-content a[data-pk="rm"]'); await page.waitForTimeout(300);
    c('Remove from the parking popup', await page.evaluate(() => trip.parking === null) && await page.locator('.poi.pk.mine').count() === 0);
    c('no page errors (parking)', errors.length === 0, errors.join(' | ')); await ctx.close();
    // Apple Maps on iPhone
    const I = await open(browser, url, { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148' });
    await I.page.goto(url); await ready(I.page);
    await I.page.evaluate(() => { trip.parking = { lat: 37.8331, lng: -122.4772, name: 'Lot' }; changed(); });
    await view(I.page, 1);
    c('Drive there uses Apple Maps on iPhone', await I.page.getAttribute('#driveBtn', 'href') === 'https://maps.apple.com/?daddr=37.833100,-122.477200&dirflg=d', await I.page.getAttribute('#driveBtn', 'href'));
    await I.ctx.close(); }

  { // Stops: a waypoint can carry a pause (lunch), counted into the duration and every later arrival
    const { ctx, page, errors } = await open(browser, url);
    await page.goto(url); await ready(page);
    await seedRoute(page, [[37.80, -122.45], [37.83, -122.45], [37.86, -122.45]]); // 1.8 nm legs at 3 kt: 36 min each
    await view(page, 1);
    const dur0 = await page.text('#dur');
    await view(page, 2);
    await page.evaluate(() => routeLayer.getLayers().filter(l => l.getIcon)[1].openPopup()); await page.waitForTimeout(200);
    c('waypoint popup offers Stop here', /Stop here/.test(await page.text('.leaflet-popup-content')));
    await page.evaluate(() => { const a = ['45', 'Lunch']; window.prompt = () => a.shift(); }); // minutes, then the suggested name
    await page.click('.leaflet-popup-content [data-pause]'); await page.waitForTimeout(300);
    const p = await page.evaluate(() => trip.route[1]);
    c('stop saved on the waypoint, named Lunch by default', p[3] === 45 && p[2] === 'Lunch', JSON.stringify(p));
    c('stop shown next to the waypoint on the map', /Lunch · ⏸ 45 min/.test(await page.text('.wpname')), await page.text('.wpname'));
    await view(page, 1);
    const dur1 = await page.text('#dur'), legs = await page.text('#legs');
    c('duration includes the stop', dur0 === '1 h 12' && dur1 === '1 h 57' && /1 stop 45 min/.test(legs), `${dur0} → ${dur1}; ${legs}`);
    await page.click('#wpDetails summary'); await page.waitForTimeout(200);
    const rows = await page.locator('#routeTable tr').allInnerTexts();
    const t = s => { const [h, m] = s.match(/(\d+):(\d\d)/).slice(1).map(Number); return h * 60 + m; };
    c('arrival after the stop is 45 min later; the stop shows its leave time', /⏸ 45 min/.test(rows[2]) && /leave/.test(rows[2]) && t(rows[3].split('\t').pop()) - t(rows[2].split('\t').pop()) === 36 + 45, rows.join(' | '));
    const txt = await page.evaluate(() => planText());
    c('Share plan lists the stop', /2 Lunch .*stop 45 min \(leave/.test(txt), txt);
    // moving the waypoint keeps its stop
    await page.evaluate(() => { const m = routeLayer.getLayers().filter(l => l.getIcon)[1]; m.setLatLng([37.831, -122.451]); m.fire('dragend'); });
    c('dragging keeps the stop and the name', await page.evaluate(() => trip.route[1][3] === 45 && trip.route[1][2] === 'Lunch'));
    await view(page, 2);
    await page.evaluate(() => routeLayer.getLayers().filter(l => l.getIcon)[1].openPopup()); await page.waitForTimeout(200);
    await page.evaluate(() => { window.prompt = () => '0'; }); await page.click('.leaflet-popup-content [data-pause]'); await page.waitForTimeout(300);
    c('0 removes the stop, keeps the name', await page.evaluate(() => trip.route[1].length === 3 && trip.route[1][2] === 'Lunch'));
    c('no page errors (stops)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // Boat launches: SF Bay Area Water Trail sites (shipped) plus OSM ramps and put-ins
    const { ctx, page, errors } = await open(browser, url);
    await page.goto(url); await ready(page); await view(page, 2);
    await page.evaluate(() => map.setView([37.87, -122.31], 13, { animate: false })); await page.waitForTimeout(300);
    c('🛶 launches button on paddle trips', await page.isVisible('#lnBtn'));
    await page.click('#lnBtn'); await page.waitForFunction(() => document.querySelectorAll('.poi.ln:not(.wt)').length > 0, null, { timeout: 5000 }).catch(() => {});
    const n = await page.evaluate(() => ({ wt: document.querySelectorAll('.poi.ln.wt').length, osm: document.querySelectorAll('.poi.ln:not(.wt)').length, all: waterTrail.sites?.length }));
    c('🛶 shows Water Trail sites (48 shipped) and OSM put-ins, without duplicating a Water Trail site', n.all === 48 && n.wt >= 2 && n.osm === 1, JSON.stringify(n));
    await page.evaluate(() => POI.launch.layer.getLayers().find(m => Math.abs(m.getLatLng().lat - waterTrail.sites.find(s => s.id === 'wt-albany-beach').lat) < 1e-6).openPopup()); await page.waitForTimeout(300);
    const pop = await page.text('.leaflet-popup-content');
    c('Water Trail popup: name, manager, launch, facilities, parking and links', /Albany Beach/.test(pop) && /Launch:/.test(pop) && /Facilities:/.test(pop) && /Parking/.test(pop)
      && await page.locator('.leaflet-popup-content a[href^="https://sfbaywatertrail.org/trailhead/"]').count() === 1 && await page.locator('.leaflet-popup-content a[href*="google.com/maps/dir"]').count() === 1, pop.slice(0, 200));
    await page.click('.leaflet-popup-content [data-wtstart]'); await page.waitForTimeout(200);
    c('Start route here puts the launch at the start of the route', await page.evaluate(() => trip.route.length === 1 && trip.route[0][2] === 'Albany Beach'));
    await page.screenshot({ path: path.join(OUT, 'feat-launches.png') });
    await page.click('#tabs [data-view="0"]'); await page.click('#newHike'); await page.waitForTimeout(500);
    c('no launches on a hike', await page.isHidden('#lnBtn') && await page.evaluate(() => !map.hasLayer(POI.launch.layer)));
    c('no page errors (launches)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // Satellite layer and scale bar
    const { ctx, page, errors } = await open(browser, url);
    const tiles = []; page.on('request', r => { if (r.url().includes('USGSImageryOnly')) tiles.push(r.url()); });
    await page.goto(url); await ready(page); await view(page, 2);
    const names = [];
    for (let i = 0; i < 4; i++){ names.push(await page.text('#layerBtn')); await page.click('#layerBtn'); await page.waitForTimeout(150); }
    c('layer button cycles Chart, Street, Topo, Sat (satellite)', names.join() === 'Chart,Street,Topo,Sat' && (await page.text('#layerBtn')) === 'Chart', names.join());
    await page.click('#layerBtn'); await page.click('#layerBtn'); await page.click('#layerBtn'); await page.waitForTimeout(500);
    c('Satellite loads USGS imagery tiles and is remembered', (await page.text('#layerBtn')) === 'Sat' && tiles.length > 0 && /\/tile\/\d+\/\d+\/\d+$/.test(tiles[0])
      && await page.evaluate(() => settings.layer === 'sat'), tiles[0]);
    c('Satellite credited', /USGS The National Map: imagery/.test(await page.text('.leaflet-control-attribution')));
    { // closer in, USGS imagery runs out (z16): NAIP aerial photos, one Web Mercator box per tile; outside the lower 48, USGS tiles
      const naip = []; page.on('request', r => { if (r.url().includes('USGSNAIPPlus')) naip.push(r.url()); });
      await page.evaluate(() => map.setView([38.2401, -121.4139], 17)); await page.waitForTimeout(800);
      c('Sharp satellite is off by default: USGS imagery only, stretched past z16', !(await page.evaluate(() => settings.naip)) && !(await page.isChecked('#sNaip')) && naip.length === 0
        && await page.evaluate(() => base.options.maxNativeZoom === 16), naip[0]);
      await page.evaluate(() => { showView(0); document.querySelectorAll('#views details').forEach(d => d.open = true); });
      await page.check('#sNaip'); await page.evaluate(() => showView(2)); await page.waitForTimeout(800);
      c('turned on in Settings, it is kept and credited', await page.evaluate(() => settings.naip && LS.get('settings').naip && base.options.maxNativeZoom === 18)
        && /imagery, NAIP/.test(await page.text('.leaflet-control-attribution')));
      const W17 = 2 * 20037508.342789244 / 2 ** 17, u = naip.find(x => x.includes('/exportImage?')), q = u && new URL(u).searchParams, b = q && q.get('bbox').split(',').map(Number);
      c('Sat close in draws NAIP aerial photos, one tile box each', !!u && q.get('f') === 'image' && q.get('bboxSR') === '3857' && Math.abs(b[2] - b[0] - W17) < 0.1
        && Math.abs(Math.round((b[0] + 20037508.342789244) / W17) * W17 - 20037508.342789244 - b[0]) < 0.01 && Math.abs(b[3] - b[1] - W17) < 0.1, u);
      c('NAIP not used zoomed out', await page.evaluate(() => satTile(12, 660, 1580)).then(t => t.includes('USGSImageryOnly/MapServer/tile/12/1580/660')));
      c('NAIP not used outside the lower 48', await page.evaluate(() => { const z = 17, n = 2 ** z; return satTile(z, Math.floor((-157.8 + 180) / 360 * n), 57000); }).then(t => t.includes('USGSImageryOnly')));
      await page.evaluate(() => { settings.naip = false; saveSettings(); setLayer('sat'); map.setView([37.81, -122.45], 12); }); await page.waitForTimeout(300); }
    await page.screenshot({ path: path.join(OUT, 'feat-satellite.png') });
    const scale = () => page.text('.leaflet-control-scale-line');
    c('scale bar on the map in nautical miles or feet for a paddle', await page.isVisible('.leaflet-control-scale') && /^\d+ (nm|ft)$/.test(await scale()), await scale());
    const lay = await page.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), sc = r('.leaflet-control-scale'), W = innerWidth;
      return { mid: Math.abs(sc.left + sc.width / 2 - W / 2), rows: [['#wcBtn', '#aisBtn'], ['#pkBtn', '#curBtn'], ['#lnBtn', '#seaBtn']].map(([a, b]) => [r(a).bottom - r(b).bottom, r(a).width - r(b).width, r(a).left - (W - r(b).right)]) }; });
    const clear = () => page.evaluate(() => { const a = map.attributionControl.getContainer().getBoundingClientRect().top;
      return ['#wcBtn', '#pkBtn', '#aisBtn', '#curBtn', '#seaBtn', '#wxBtn', '.leaflet-control-scale'].map(s => document.querySelector(s)).filter(e => e.offsetParent)
        .every(e => e.getBoundingClientRect().bottom <= a - 4); });
    c('buttons and scale stay above the map credits', await clear());
    await page.evaluate(() => { map.attributionControl.addAttribution('A very long credit line for testing that wraps the credits over several lines on a phone screen'); }); await page.waitForTimeout(200);
    c('...also when the credits wrap onto more lines', await clear());
    await page.evaluate(() => map.attributionControl.removeAttribution('A very long credit line for testing that wraps the credits over several lines on a phone screen'));
    c('scale bar at the bottom middle; left and right buttons mirror each other', lay.mid < 2 && lay.rows.flat().every(v => Math.abs(v) < 1), JSON.stringify(lay));
    await page.evaluate(() => map.setZoom(9, { animate: false })); await page.waitForTimeout(200);
    c('zoomed out the scale reads nm', /^\d+ nm$/.test(await scale()), await scale());
    await page.evaluate(() => { settings.units.paddle = 'km'; changed(); }); await page.waitForTimeout(100);
    c('scale follows the unit setting (km)', /^\d+ km$/.test(await scale()), await scale());
    await page.evaluate(() => map.setZoom(17, { animate: false })); await page.waitForTimeout(200);
    c('zoomed in it reads metres', /^\d+ m$/.test(await scale()), await scale());
    // sea marks: ⚓ on paddle trips toggles OpenSeaMap over the base map, remembered
    const sea = []; page.on('request', r => { if (r.url().includes('tiles.openseamap.org/seamark/')) sea.push(r.url()); });
    await page.evaluate(() => map.setZoom(13, { animate: false }));
    c('⚓ sea marks button on paddle trips, off at first', await page.isVisible('#seaBtn') && !(await page.evaluate(() => document.querySelector('#seaBtn').classList.contains('on'))));
    await page.click('#seaBtn'); await page.waitForTimeout(400);
    c('⚓ shows OpenSeaMap sea marks and is remembered', sea.length > 0 && await page.evaluate(() => settings.seamarks === true && map.hasLayer(seaLayer) && document.querySelector('#seaBtn').classList.contains('on'))
      && /OpenSeaMap/.test(await page.text('.leaflet-control-attribution')), sea[0]);
    c('⚓ toast offers the legend', /Tap here for the legend/.test(await page.text('#toast')));
    await page.click('#toast'); await page.waitForTimeout(400);
    const lg = await page.evaluate(() => ({ open: !$('#helpPage').hidden && $('#helpSeamarks').open, svgs: document.querySelectorAll('#helpSeamarks .sm svg').length,
      red: !!document.querySelector('#smLateral svg rect[fill="#d40000"]'), cones: document.querySelectorAll('#smCardinal svg path[fill="#111"]').length }));
    c('tapping it opens the sea marks legend with drawn symbols in colour', lg.open && lg.svgs >= 23 && lg.red && lg.cones === 8, JSON.stringify(lg));
    await page.locator('#helpSeamarks').screenshot({ path: path.join(OUT, 'feat-seamark-legend.png') });
    await page.click('#helpClose'); await page.waitForTimeout(300);
    await page.click('#layerBtn'); await page.waitForTimeout(200);
    c('sea marks stay on when the base layer changes', await page.evaluate(() => map.hasLayer(seaLayer)));
    await page.screenshot({ path: path.join(OUT, 'feat-seamarks.png') });
    await page.click('#seaBtn'); await page.waitForTimeout(200);
    c('⚓ again turns sea marks off', await page.evaluate(() => !settings.seamarks && !seaLayer));
    await page.click('#seaBtn');
    await page.click('#tabs [data-view="0"]'); await page.click('#newHike'); await page.waitForTimeout(500);
    c('no sea marks on a hike', await page.isHidden('#seaBtn') && await page.evaluate(() => !seaLayer));
    // radar and satellite: ☁ cycles radar → radar + satellite → satellite, hold turns it off
    const wxReq = []; page.on('request', r => { if (/mesonet\.agron|gibs\.earthdata|rainviewer/.test(r.url())) wxReq.push(r.url()); });
    await view(page, 2);
    await page.evaluate(() => map.setView([37.8, -122.4], 9, { animate: false })); await page.waitForTimeout(200);
    c('☁ radar button on a hike too, off at first', await page.isVisible('#wxBtn') && await page.isHidden('#wxBar') && await page.evaluate(() => !settings.wxMode));
    await page.click('#wxBtn'); await page.waitForTimeout(600);
    const iem = wxReq.filter(u => u.includes('/nexrad-n0q-900913/'));
    c('☁ in the US shows the latest NEXRAD radar (IEM) with its age', iem.length > 0 && await page.evaluate(() => settings.wxMode === 1 && wx.src === 'iem' && wx.frames.length === 11 && !wx.sat.length)
      && (await page.text('#wxTime')) === 'Radar latest' && /NEXRAD/.test(await page.text('.leaflet-control-attribution')), iem[0]);
    await page.click('#wxPlay'); await page.waitForTimeout(900);
    c('▶ loads the last hour (5-minute frames back to 50 min) and steps through it', wxReq.some(u => u.includes('nexrad-n0q-900913-m50m/')) && wxReq.some(u => u.includes('nexrad-n0q-900913-m05m/'))
      && await page.evaluate(() => wx.frames.every(f => f.layer)) && /^Radar (−\d+ min|latest)$/.test(await page.text('#wxTime')) && (await page.text('#wxPlay')) === '❚❚');
    await page.screenshot({ path: path.join(OUT, 'feat-radar.png') });
    await page.click('#wxPlay'); await page.waitForTimeout(100);
    c('❚❚ stops on the latest frame and drops the others', (await page.text('#wxTime')) === 'Radar latest' && await page.evaluate(() => wx.frames.filter(f => f.layer).length === 1));
    await page.click('#wxBtn'); await page.waitForTimeout(500);
    const sat = wxReq.filter(u => u.includes('gibs.earthdata'));
    c('second tap adds GIBS infrared satellite (GOES-West here)', await page.evaluate(() => settings.wxMode === 2 && wx.sat.length === 3 && wx.frames.length > 0)
      && sat.some(u => u.includes('GOES-West_ABI_Band13_Clean_Infrared')) && !sat.some(u => u.includes('Himawari')), sat[0]);
    await page.click('#wxBtn'); await page.waitForTimeout(300);
    c('third tap: satellite only', await page.evaluate(() => settings.wxMode === 3 && !wx.frames.length && wx.sat.length === 3) && await page.isHidden('#wxPlay') && /Satellite/.test(await page.text('#wxTime')));
    await hold(page, '#wxBtn');
    c('hold turns radar and satellite off', await page.evaluate(() => !settings.wxMode && !wx.sat.length && !wx.frames.length) && await page.isHidden('#wxBar'));
    await page.click('#wxBtn'); await page.waitForTimeout(300);
    c('next tap comes back to the last mode (satellite)', await page.evaluate(() => settings.wxMode === 3));
    await page.click('#wxBtn'); await page.waitForTimeout(100);
    await page.evaluate(() => map.setView([51.5, -0.1], 9, { animate: false })); await page.waitForTimeout(900);
    const rv = wxReq.filter(u => u.includes('tilecache.rainviewer.com'));
    c('outside the US radar comes from RainViewer (10-minute frames, Universal Blue)', await page.evaluate(() => wx.src === 'rv' && wx.frames.length === 4 && wx.frames[0].ago === 30)
      && rv.length > 0 && /\/v2\/radar\/\d+\/256\/\d+\/\d+\/\d+\/2\/1_1\.png$/.test(rv[0]), rv[0]);
    await page.evaluate(() => { setWxMode(0); map.setView([37.8, -122.4], 12); }); await page.waitForTimeout(200);
    c('no page errors (satellite, scale)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // PDF maps from the map view: auto-placement from printed GPS labels, adjust, persistence, opacity
    const { ctx, page, errors } = await open(browser, url);
    page.promptAnswer = 'Test brochure';
    await page.goto(url); await ready(page); await view(page, 2);
    await page.click('#mapsBtn'); await page.waitForSelector('#addPdf');
    c('PDF button opens the maps sheet', /Overlay PDF maps/.test(await page.text('#sheet')) && /None yet/.test(await page.text('#sheet')));
    await page.click('#pdfHelp'); await page.waitForTimeout(700);
    c('PDF list links to PDF help, which covers Auto-align', await page.evaluate(() => !document.querySelector('#helpPage').hidden && !document.querySelector('#sheet').open && document.querySelector('#helpPdf').open)
      && /Auto-align/.test(await page.text('#helpPdf')) && /Undo align/.test(await page.text('#helpPdf')));
    c('Tomales Bay and SF Bay help follows PDF help, links open in a new tab', await page.evaluate(() => { const h = document.querySelector('#helpWaters'), l = [...h.querySelectorAll('a')];
      return h.previousElementSibling.id === 'helpPdf' && l.length >= 8 && l.every(a => a.target === '_blank' && a.rel === 'noopener' && a.href.startsWith('https://')) && l.some(a => a.href.includes('nps.gov/pore')) && l.some(a => a.href.includes('sfbaywatertrail.org')); }));
    await page.click('#helpClose'); await page.waitForTimeout(200);
    c('closing PDF help returns to the map', await page.evaluate(() => state.view === 2) && await page.isHidden('#helpPage'));
    await page.setInputFiles('#pdfFile', path.join(OUT, 'brochure.pdf'));
    await page.waitForSelector('#nSave', { timeout: 60000 });
    c('PDF labels detected', /Found 3 GPS labels/.test(await page.text('#toast')), await page.text('#toast'));
    c('4 handles + centre while placing', await page.locator('.nudge').count() === 4 && await page.locator('.nudge-c').count() === 1);
    c('opacity control visible', await page.isVisible('#opBar'));
    await page.screenshot({ path: path.join(OUT, 'feat-pdf-nudge.png') });
    // ⟳ 90° turns a sideways brochure in place; twice more and back to the start, then Cancel-proof
    const geo = () => page.evaluate(() => { const l = state.nudge.layer, c = l.getBounds().getCenter(); return { w: l._rawImage?.naturalWidth || 0, tl: l._topLeft, tr: l._topRight, c: [c.lat, c.lng] }; });
    const g0 = await geo();
    await page.click('#nRot'); await page.waitForFunction(w => state.nudge.layer._rawImage?.naturalWidth && state.nudge.layer._rawImage.naturalWidth !== w, g0.w, { timeout: 5000 }).catch(() => {});
    const g1 = await geo();
    c('⟳ 90° rotates the picture, keeping its place', g1.w > 0 && g1.w !== g0.w && Math.abs(g1.c[0] - g0.c[0]) < 1e-3 && Math.abs(g1.c[1] - g0.c[1]) < 1e-3 && await page.locator('.nudge').count() === 4, JSON.stringify([g0, g1]));
    for (let i = 0; i < 3; i++){ const w = (await geo()).w; await page.click('#nRot'); await page.waitForFunction(w => state.nudge.layer._rawImage?.naturalWidth && state.nudge.layer._rawImage.naturalWidth !== w, w, { timeout: 5000 }).catch(() => {}); await page.waitForTimeout(100); }
    const g4 = await geo();
    c('four turns bring it back', g4.w === g0.w && Math.abs(g4.tl.lat - g0.tl.lat) < 1e-6 && Math.abs(g4.tl.lng - g0.tl.lng) < 1e-6, JSON.stringify([g0.tl, g4.tl]));
    await page.click('#nSave'); await page.waitForTimeout(300);
    const m = await page.evaluate(async () => (await idb.all('trailMaps'))[0]);
    // page top-left (0,792) maps to about lat 37.946, lon -122.55; labels are drawn from their baseline, so allow some slack
    c('PDF map placed from labels', m && Math.abs(m.topLeft[0] - 37.946) < 0.03 && Math.abs(m.topLeft[1] + 122.55) < 0.03, m && JSON.stringify(m.topLeft));
    c('PDF map shown after save', await page.evaluate(() => shownMaps.size) === 1 && await page.locator('img.leaflet-image-layer').count() === 1);
    c('PDF button marked on', await page.evaluate(() => document.querySelector('#mapsBtn').classList.contains('on')));
    await page.evaluate(() => { const o = document.querySelector('#opacity'); o.value = 0.4; o.dispatchEvent(new Event('input')); });
    c('opacity applies', await page.evaluate(() => [...shownMaps.values()][0].layer.options.opacity) === 0.4);
    await page.reload(); await ready(page); await page.waitForTimeout(500);
    c('shown PDF map restored on reload', await page.locator('img.leaflet-image-layer').count() === 1);
    await page.click('#mapsBtn'); await page.waitForSelector('#sheet [data-adjust]');
    await page.click('#sheet [data-adjust]'); await page.waitForSelector('#nSave');
    const h = await page.locator('.nudge-c').boundingBox();
    await page.mouse.move(h.x + 17, h.y + 17); await page.mouse.down(); await page.mouse.move(h.x + 60, h.y + 17, { steps: 5 }); await page.mouse.up();
    await page.click('#nSave'); await page.waitForTimeout(300);
    const m2 = await page.evaluate(async () => (await idb.all('trailMaps'))[0]);
    c('adjust moves and saves', m2.topLeft[1] > m.topLeft[1] && /adjusted/.test(m2.method), `${m.topLeft[1]} -> ${m2.topLeft[1]} ${m2.method}`);
    await page.click('#mapsBtn'); await page.waitForSelector('#sheet [data-adjust]');
    await page.click('#sheet [data-adjust]'); await page.waitForSelector('#nRot');
    await page.click('#nRot'); await page.waitForTimeout(500); await page.click('#nSave'); await page.waitForTimeout(300);
    const m3 = await page.evaluate(async () => { const m = (await idb.all('trailMaps'))[0], b = await createImageBitmap(m.imageBlob); return { w: m.imageWidth, h: m.imageHeight, bw: b.width, bh: b.height }; });
    c('a rotated map saves turned', m3.w === m2.imageHeight && m3.h === m2.imageWidth && m3.bw === m3.w && m3.bh === m3.h, JSON.stringify(m3));
    await page.click('#mapsBtn'); await page.waitForSelector('#sheet [data-adjust]');
    await page.click('#sheet [data-adjust]'); await page.waitForSelector('#nRot');
    await page.click('#nRot'); await page.waitForTimeout(500); await page.click('#nCancel'); await page.waitForTimeout(300);
    c('Cancel after a turn keeps the saved picture', await page.evaluate(async w => (await idb.all('trailMaps'))[0].imageWidth === w, m3.w) && await page.evaluate(w => [...shownMaps.values()][0] && true, 0));
    await page.click('#mapsBtn'); await page.waitForSelector('#sheet [data-pdfmap]');
    await page.click('#sheet [data-pdfmap]'); await page.waitForTimeout(300);
    c('Hide removes the overlay', await page.locator('img.leaflet-image-layer').count() === 0 && await page.isHidden('#opBar'));
    await page.click('#sheet [data-close]');
    // a printed scale sizes the map: 612 pt wide at 1:24,000 is 5,182 m
    page.promptAnswer = 'Scaled';
    await page.setInputFiles('#pdfFile', path.join(OUT, 'scaled.pdf'));
    await page.waitForSelector('#nSave', { timeout: 60000 });
    const wM = await page.evaluate(() => state.nudge.layer._topLeft.distanceTo(state.nudge.layer._topRight));
    c('printed scale sizes a PDF with no position data', /Sized from the map's printed scale \(1:24,000\)/.test(await page.text('#toast')) && Math.abs(wM - 5182) < 60, `${wM.toFixed(0)} m; ${await page.text('#toast')}`);
    c('printed scale parsing: ratios and inch-equals forms', await page.evaluate(async () => { const { printedScale: p } = await import('./pdfmap.js');
      return p('Scale 1:63,360')?.ratio === 63360 && p('1 : 24000')?.ratio === 24000 && p('1 inch = 2,000 feet')?.ratio === 24000 && p('1 in = 1 mile')?.ratio === 63360 && p('Call 1:30 pm') === null && p('no scale here') === null; }));
    await page.click('#nCancel');
    page.promptAnswer = 'Plain';
    await page.setInputFiles('#pdfFile', path.join(OUT, 'plain.pdf'));
    await page.waitForSelector('#nSave', { timeout: 60000 });
    c('PDF without position data: manual placement', /Drag the points/.test(await page.text('#toast')), await page.text('#toast'));
    await page.click('#nCancel');
    c('cancel discards it', await page.evaluate(async () => (await idb.all('trailMaps')).length) === 1);
    await page.click('#mapsBtn'); await page.waitForSelector('#sheet [data-rmpdf]');
    await page.click('#sheet [data-rmpdf]'); await page.waitForTimeout(300);
    c('delete PDF map', await page.evaluate(async () => (await idb.all('trailMaps')).length) === 0);
    c('no page errors (pdf)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // A placed map from the library (Tomales Bay, NPS): Save as GeoPDF and read it back
    const { ctx, page, errors } = await open(browser, url);
    await page.goto(url); await ready(page); await view(page, 2);
    await page.click('#mapsBtn'); await page.waitForSelector('#libBtn'); await page.click('#libBtn');
    await page.click('[data-libadd="tomales-bay"]');
    await page.waitForFunction(() => shownMaps.has('lib-tomales-bay'), null, { timeout: 15000 });
    const m = await page.evaluate(async () => { const m = await idb.get('trailMaps', 'lib-tomales-bay'); return { ...m, size: m.imageBlob.size, imageBlob: null }; });
    c('library map copied to the phone, placed over Tomales Bay', m.size === 559295 && /map library, National Park Service/.test(m.method) && Math.abs(m.topLeft[0] - 38.27) < 0.01 && Math.abs(m.topLeft[1] + 123.04) < 0.01, JSON.stringify(m.topLeft));
    c('library map shown and the map zooms to it', await page.locator('img.leaflet-image-layer').count() === 1 && await page.evaluate(() => map.getBounds().contains([38.18, -122.94])));
    await page.click('#mapsBtn'); await page.waitForSelector('#sheet [data-rmpdf]');
    // Save as GeoPDF: one page with the map, its placement as GeoPDF metadata that Outback reads back exactly
    await page.evaluate(() => { shareFile = async (name, data, type) => { window.__geo = { name, data, type }; return true; }; });
    await page.click('#sheet [data-geopdf="lib-tomales-bay"]'); await page.waitForFunction(() => window.__geo);
    const g = await page.evaluate(async () => { const m = await idb.get('trailMaps', 'lib-tomales-bay'), { name, data, type } = window.__geo;
      const r = await (await import('./pdfmap.js')).parseGeoPdf(new File([data], name, { type })), img = await createImageBitmap(m.imageBlob);
      const off = (a, b) => Math.hypot((a[0] - b[0]) * 111000, (a[1] - b[1]) * 87000);
      const again = await (await import('./pdfmap.js')).parseGeoPdf(new File([await geoPdf({ ...m, name: 'Tomales-GeoPDF-2', imageBlob: r.imageBlob })], 'x.pdf'));
      return { name, type, method: r.method, same: m.imageBlob.type === 'image/jpeg' && r.imageBlob.size === m.imageBlob.size && r.imageWidth === img.width && again.imageBlob.size === m.imageBlob.size,
        names: [r.name, again.name, mapName(again.name), mapName('Lake GeoPDF (1)'), mapName('Lake_geopdf'), mapName('GeoPDF')], err: Math.max(off(r.topLeft, m.topLeft), off(r.topRight, m.topRight), off(r.bottomLeft, m.bottomLeft)), aspect: [r.imageWidth / r.imageHeight, img.width / img.height] }; });
    c('Save as GeoPDF: a PDF whose GeoPDF placement matches the map', g.type === 'application/pdf' && /GeoPDF\.pdf$/.test(g.name) && g.method === 'embedded metadata' && g.err < 2 && Math.abs(g.aspect[0] - g.aspect[1]) < .01, JSON.stringify(g));
    c('re-importing an export keeps the original JPEG, not a re-rendered copy', g.same, JSON.stringify(g));
    c('the map name comes back without the added GeoPDF', JSON.stringify(g.names) === JSON.stringify([g.names[0], 'Tomales-GeoPDF-2', 'Tomales', 'Lake', 'Lake', 'GeoPDF']) && !/GeoPDF/.test(g.names[0]), JSON.stringify(g.names));
    c('added library map is in your maps', /Tomales Bay boat-in camping/.test(await page.text('#sheet')));
    await page.click('#sheet [data-rmpdf]'); await page.waitForTimeout(300);
    c('deleting it removes it from the phone', await page.evaluate(async () => !(await idb.get('trailMaps', 'lib-tomales-bay')) && shownMaps.size === 0));
    await page.click('#sheet [data-close]');
    c('no page errors (library map)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // Auto-align: match the lake drawn on the PDF to OpenStreetMap water
    const { LAKE, lakeGeo } = require('./make-pdf');
    const ring = [...LAKE, LAKE[0]].map(([x, y]) => { const [lat, lon] = lakeGeo(x, y); return { lat, lon }; });
    const { ctx, page, errors } = await open(browser, url, {}, { overpass: [{ type: 'way', id: 1, geometry: ring }] });
    page.promptAnswer = 'Lake park';
    await page.goto(url); await ready(page); await view(page, 2);
    await page.setInputFiles('#pdfFile', path.join(OUT, 'lake.pdf'));
    await page.waitForSelector('#nAlign', { timeout: 60000 });
    c('Auto-align button in the placing bar', await page.isVisible('#nAlign') && (await page.text('#nAlign')) === 'Auto-align');
    // knock it off by dragging the centre, as a rough hand placement would be
    const h = await page.locator('.nudge-c').boundingBox();
    await page.mouse.move(h.x + 17, h.y + 17); await page.mouse.down(); await page.mouse.move(h.x + 29, h.y + 7, { steps: 5 }); await page.mouse.up();
    // true top-left corner: image (0,0) is page point (0, 792)
    const [tLat, tLon] = lakeGeo(0, 792), M = 111000, err = p => Math.hypot((p.lat - tLat) * M, (p.lng - tLon) * M * Math.cos(tLat * Math.PI / 180));
    const corner = () => page.evaluate(() => state.nudge.layer._topLeft);
    const e0 = err(await corner());
    // the first Overpass server is busy and sends an HTML page with status 200: the next server answers
    await page.route('https://overpass-api.de/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<?xml version="1.0"?><html><body>rate_limited</body></html>' }));
    const t0 = Date.now(); await page.click('#nAlign');
    await page.waitForFunction(() => /Lined up|failed|No water|not near|Could not/.test(document.querySelector('#toast').textContent), null, { timeout: 30000 });
    const ms = Date.now() - t0, toast = await page.text('#toast'), e1 = err(await corner());
    c('Auto-align lines the lake up with OSM water', /Lined up with OpenStreetMap water/.test(toast) && e1 < 15 && e0 > 100, `${e0.toFixed(0)} m -> ${e1.toFixed(0)} m; ${toast}`);
    c('Auto-align reports the shoreline mismatch before and after', /off by \d+ ft → \d+ ft/.test(toast), toast);
    c('Auto-align takes under 5 s', ms < 5000, ms + ' ms');
    const busy = await page.evaluate(async () => { try{ await (await loadAlign()).overpassJson('x', null, ['https://overpass-api.de/api/interpreter']); }catch(e){ return e.message; } });
    c('every Overpass server busy: says so instead of a JSON parse error', /busy\. Try again/.test(busy) && !/JSON|token/.test(busy), busy);
    await page.unroute('https://overpass-api.de/**');
    c('OSM water drawn while placing', await page.locator('path.leaflet-interactive, path').count() > 0 && await page.evaluate(() => { let n = 0; map.eachLayer(l => { if (l instanceof L.Polyline && l.options.dashArray === '4 4') n++; }); return n === 1; }));
    await page.screenshot({ path: path.join(OUT, 'feat-pdf-align.png') });
    c('Undo align offered', (await page.text('#nAlign')) === 'Undo align');
    await page.click('#nAlign'); await page.waitForTimeout(200);
    c('Undo align puts the placement back', Math.abs(err(await corner()) - e0) < 1 && (await page.text('#nAlign')) === 'Auto-align');
    await page.click('#nAlign');
    await page.waitForFunction(() => document.querySelector('#nAlign').textContent === 'Undo align', null, { timeout: 30000 });
    await page.click('#nSave'); await page.waitForTimeout(300);
    const m = await page.evaluate(async () => (await idb.all('trailMaps'))[0]);
    c('aligned placement saved', err({ lat: m.topLeft[0], lng: m.topLeft[1] }) < 15, JSON.stringify(m.topLeft));
    c('OSM water kept with the map', m.water?.lines?.length === 1 && m.water.bbox.length === 4);
    // offline later: re-align from the saved water, no new lookup
    const hits = ctx.overpassHits;
    await ctx.setOffline(true);
    await page.click('#mapsBtn'); await page.waitForSelector('#sheet [data-adjust]');
    await page.click('#sheet [data-adjust]'); await page.waitForSelector('#nAlign');
    const h2 = await page.locator('.nudge-c').boundingBox();
    await page.mouse.move(h2.x + 17, h2.y + 17); await page.mouse.down(); await page.mouse.move(h2.x + 5, h2.y + 28, { steps: 5 }); await page.mouse.up();
    await page.click('#nAlign');
    await page.waitForFunction(() => /Lined up|failed|No water|not near|Could not|connection/.test(document.querySelector('#toast').textContent), null, { timeout: 30000 });
    c('Auto-align works offline from the saved water', /Lined up/.test(await page.text('#toast')) && err(await corner()) < 15 && ctx.overpassHits === hits, await page.text('#toast'));
    await page.click('#nCancel'); await ctx.setOffline(false);
    // a map with no water says so
    page.promptAnswer = 'No water';
    await page.setInputFiles('#pdfFile', path.join(OUT, 'brochure.pdf'));
    await page.waitForSelector('#nAlign', { timeout: 60000 });
    await page.click('#nAlign');
    await page.waitForFunction(() => /No water found/.test(document.querySelector('#toast').textContent), null, { timeout: 30000 }).catch(() => {});
    c('map without water: Auto-align says no water found', /No water found on this map/.test(await page.text('#toast')), await page.text('#toast'));
    // brochures over aerial photos paint rivers strong blue (0,112,248), not light blue
    c('strong-blue rivers on a photo count as water', await page.evaluate(async () => { const A = await import('./align.js'), W = 300, H = 200, px = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++){ const i = (y * W + x) * 4, river = Math.abs(y - 100 - 30 * Math.sin(x / 40)) < 9;
        px.set(river ? [0, 112, 248, 255] : [70 + (x * 7 + y * 13) % 40, 90 + (x * 11) % 30, 50, 255], i); }
      const w = A.findWater(px, W, H); return !!w && w.comps.length === 1 && w.color[0] < 10 && w.color[2] > 240; }));
    await page.click('#nCancel');
    c('no page errors (align)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // copy PDF maps from the GPS Map app on the same origin
    const { ctx, page } = await open(browser, url);
    await page.goto(url); await ready(page); await view(page, 2);
    await page.evaluate(() => new Promise(res => {
      const r = indexedDB.open('gpsmapdb3', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('regions', { keyPath: 'id' }); r.result.createObjectStore('trailMaps', { keyPath: 'id' }); };
      r.onsuccess = () => { const t = r.result.transaction(['trailMaps'], 'readwrite');
        t.objectStore('trailMaps').put({ id: 'g2', name: 'Pleasanton Ridge', imageBlob: new Blob(['x'], { type: 'image/jpeg' }), imageWidth: 10, imageHeight: 10, topLeft: [37.7, -121.9], topRight: [37.7, -121.8], bottomLeft: [37.6, -121.9], method: 'manual placement', createdAt: 1 });
        t.oncomplete = () => { r.result.close(); res(); }; };
    }));
    await page.click('#mapsBtn'); await page.waitForSelector('#addPdf');
    c('GPS Map copy offered', await page.isVisible('#copyGps'));
    await page.click('#copyGps'); await page.waitForTimeout(400);
    c('GPS Map PDF maps copied', /Pleasanton Ridge/.test(await page.text('#sheet')));
    await ctx.close(); }

  { // live location: on/off only, never moves the map; Get forecast saves the trip's map view
    const { ctx, page } = await open(browser, url, { geolocation: { latitude: 37.79, longitude: -122.40 } });
    await page.goto(url); await ready(page); await seedRoute(page, [[37.70, -122.60], [37.71, -122.58]]); await view(page, 2);
    await page.evaluate(() => fitTrip()); await page.waitForTimeout(300);
    const at = () => page.evaluate(() => [map.getCenter().lat, map.getCenter().lng, map.getZoom()]);
    const near = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6 && a[2] === b[2];
    const home = await at();
    await page.click('#locBtn'); await page.waitForTimeout(600);
    c('location on shows the dot without moving the map', await page.locator('.me').count() === 1 && await page.isVisible('#coords') && near(await at(), home));
    await ctx.setGeolocation({ latitude: 37.791, longitude: -122.401 }); await page.waitForTimeout(500);
    c('position updates do not move the map', near(await at(), home));
    await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.move(260, 460, { steps: 5 }); await page.mouse.up();
    c('panning keeps location on', await page.evaluate(() => state.locating && state.watch != null));
    await page.waitForTimeout(500); const panned = await at();
    c('map drag does not switch views', await page.evaluate(() => state.view) === 2);
    await hold(page, '#locBtn');
    c('cycling to off turns location off, map stays', await page.evaluate(() => state.watch == null) && await page.locator('.me').count() === 0 && near(await at(), panned));
    await page.evaluate(() => map.setView([37.705, -122.59], 13)); await page.waitForTimeout(300);
    await view(page, 1); await page.click('#fcBtn'); await waitForecast(page);
    c('Get forecast saves the current map view as the trip view', await page.evaluate(() => trip.anchor && trip.anchor.z === 13 && Math.abs(trip.anchor.c[0] - 37.705) < 1e-3), await page.evaluate(() => JSON.stringify([trip.anchor, state.view])));
    await page.evaluate(() => map.setView([37.79, -122.40], 15));
    await page.evaluate(async () => { await saveNow(); await openTrip(await idb.get('trips', trip.id)); }); await page.waitForTimeout(300);
    c('opening the trip returns to its saved view', await page.evaluate(() => { const c = map.getCenter(); return map.getZoom() === trip.anchor.z && Math.abs(c.lat - trip.anchor.c[0]) < 1e-6 && Math.abs(c.lng - trip.anchor.c[1]) < 1e-6; }));
    await page.evaluate(() => map.setView([37.0, -121.0], 9)); await view(page, 2); await page.click('#homeBtn'); await page.waitForTimeout(300);
    c('↩ goes back to the trip view', await page.evaluate(() => { const c = map.getCenter(); return map.getZoom() === trip.anchor.z && Math.abs(c.lat - trip.anchor.c[0]) < 1e-6; }));
    await page.evaluate(() => map.setView([37.79, -122.40], 15));
    await view(page, 1);
    await page.evaluate(() => map.setView([38.5, -121.0], 12)); await page.click('#fcBtn'); await waitForecast(page);
    c('forecast with the trip off screen fits the trip instead', await page.evaluate(() => L.latLng(trip.anchor.c).distanceTo([37.705, -122.59]) < 5000));
    c('a forecast with nothing new says so in the toast, no dialog', /No change since /.test(await page.text('#toast')) && !(await page.evaluate(() => sheet.open)), await page.text('#toast'));
    // something moved: one dialog lists it, then it's gone (nothing kept on the page)
    await page.evaluate(() => { const w = trip.data.wx; w.temp = w.temp.map(v => v - 3); w.wg = w.wg.map(v => v + 6); w.pop = w.pop.map(() => 40); render(); });
    await page.click('#fcBtn'); await waitForecast(page);
    const mv = await page.evaluate(() => sheet.open && [...sheet.querySelectorAll('.fcmv tr')].map(r => r.textContent));
    c('forecast changes listed in one dialog: air, wind, rain', mv && mv.some(t => /^Air\d+–\d+°F→\d+–\d+°F$/.test(t)) && mv.some(t => /wind/.test(t)) && mv.some(t => /^Rain40%→10%$/.test(t)) && !mv.some(t => /Sky|Thunder/.test(t)), JSON.stringify(mv));
    await page.click('#sheet [data-close]');
    c('closing it leaves nothing on the page', !(await page.evaluate(() => sheet.open)) && !(await page.evaluate(() => 'fcDiff' in trip)));
    // moved to the map while it loaded: the dialog waits for the Trip tab
    await page.evaluate(() => { const w = trip.data.wx; w.temp = w.temp.map(v => v + 4); render(); const f = fetchWx; fetchWx = async c => { await new Promise(r => setTimeout(r, 900)); return f(c); }; });
    await page.click('#fcBtn'); await view(page, 2); await waitForecast(page);
    c('forecast changes wait while you are on the map', !(await page.evaluate(() => sheet.open)));
    await view(page, 1);
    c('and show when you come back to the trip', await page.evaluate(() => sheet.open && /Air/.test(sheet.textContent)));
    await page.click('#sheet [data-close]');
    // another trip opened while it loaded: nothing lands in that trip, no dialog there
    const ids = await page.evaluate(async () => { const o = newTrip(); o.name = 'Other'; await idb.put('trips', o); return [trip.id, o.id]; });
    await page.evaluate(() => { const w = trip.data.wx; w.temp = w.temp.map(v => v + 4); render(); });
    await page.click('#fcBtn');
    await page.evaluate(async id => openTrip(await idb.get('trips', id)), ids[1]);
    c("the other trip's Get forecast stays ready meanwhile", await page.evaluate(() => fcBusy.size === 1 && !$('#fcBtn').disabled && $('#fcBtn').textContent === 'Get forecast'), await page.text('#fcBtn'));
    await page.waitForFunction(() => !fcBusy.size, null, { timeout: 30000 });
    c('a forecast still loading stays out of a trip opened meanwhile', await page.evaluate(id => trip.id === id && !trip.data && !trip.fetchedAt && !offlineMaps[trip.id] && !sheet.open, ids[1]) && /stopped/.test(await page.text('#toast')), await page.text('#toast'));
    await page.evaluate(async id => openTrip(await idb.get('trips', id)), ids[0]);
    c('back on the first trip: no stale dialog', !(await page.evaluate(() => sheet.open)));
    await ctx.close(); }

  { // Android: Chrome won't share .json or .gpx, so they're saved under their own name, with a pointer to the Files app
    const { ctx, page } = await open(browser, url, { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36' });
    await page.addInitScript(() => { navigator.share = async () => { window.__shared = 1; }; navigator.canShare = () => true; });
    await page.goto(url); await ready(page); await view(page, 2);
    await seedRoute(page, [[37.80, -122.45, 'Launch'], [37.81, -122.43]]);
    await view(page, 1); await page.click('#sharePlan'); await page.waitForSelector('#planJson');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('#planJson')]);
    c('Android: Outback file saved as .json in one tap, Files app hint', dl && /\.json$/.test(dl.suggestedFilename()) && !(await page.evaluate(() => window.__shared)) && !(await page.isVisible('#shareReady'))
      && /Saved .*\.json to Downloads\. To send it to Drive/.test(await page.text('#toast')), (dl && dl.suggestedFilename()) + ' ' + await page.text('#toast'));
    const [g] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }).catch(() => null), page.click('#planGpx')]);
    c('Android: GPX saved as .gpx', g && /\.gpx$/.test(g.suggestedFilename()), g && g.suggestedFilename());
    await ctx.close(); }

  { // ☀ sun mode: high contrast on screen, remembered
    const { ctx, page, errors } = await open(browser, url);
    await page.goto(url); await ready(page); await view(page, 2);
    await seedRoute(page, [[37.80, -122.45, 'Launch'], [37.81, -122.43]]);
    await view(page, 1); await page.click('#vTrip [data-sun]'); await page.waitForTimeout(200);
    const st = () => page.evaluate(() => ({ on: document.body.classList.contains('sun'), pressed: document.querySelector('#vTrips [data-sun]').getAttribute('aria-pressed'),
      muted: getComputedStyle(document.querySelector('.muted')).color, w: routeLayer.getLayers().find(l => l instanceof L.Polyline && l.options.color === '#C8167E')?.options.weight }));
    let s1 = await st();
    c('☀ turns on sun mode: dark text, both buttons pressed, thicker route', s1.on && s1.pressed === 'true' && s1.muted === 'rgb(29, 35, 41)' && s1.w === 6, JSON.stringify(s1));
    await page.reload(); await ready(page); s1 = await st();
    c('sun mode remembered', s1.on && s1.pressed === 'true', JSON.stringify(s1));
    await page.click('#vTrip [data-sun]'); await page.waitForTimeout(200); s1 = await st();
    c('☀ again turns it off', !s1.on && s1.pressed === 'false' && s1.w === 4, JSON.stringify(s1));
    c('no page errors (sun mode)', errors.length === 0, errors.join(' | ')); await ctx.close(); }

  { // service worker must not delete other apps' caches on the shared origin
    const { ctx, page } = await open(browser, url, { serviceWorkers: 'allow' });
    await page.goto(url + 'sw.js'); // any page on the origin, before Outback's worker exists
    await page.evaluate(async () => { await caches.open('map-tiles'); await caches.open('my-location-shell-v8'); await caches.open('paddle-shell-v4'); await caches.open('outback-shell-v1'); });
    await page.goto(url); await ready(page);
    await page.evaluate(() => navigator.serviceWorker.ready); await page.waitForTimeout(800);
    const keys = await page.evaluate(() => caches.keys());
    c('other apps\' caches survive', keys.includes('map-tiles') && keys.includes('my-location-shell-v8'), keys.join(', '));
    c('old shell caches removed', !keys.includes('paddle-shell-v4') && !keys.includes('outback-shell-v1') && keys.some(k => /^outback-shell-\d{4}-\d\d-\d\d[a-z]$/.test(k)), keys.join(', '));
    await ctx.close(); }
};
