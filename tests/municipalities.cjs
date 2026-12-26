'use strict';
const assert = require('node:assert/strict');
global.window = {};
require('../app/weather-post.js');
const post = window.yuriPost;
const places = post.municipalities();
assert.ok(places.length > 1700);
assert.ok(places.every(p=>p.name && p.parent && !p.stationId && !p.postalRanges.length));
assert.equal(post.lookup('1600022', places).matches[0].name,'新宿区');
assert.equal(post.search('Shinjuku', places)[0].id, 1310400);
assert.equal(post.lookup('9500000', places).matches.length,6);
assert.equal(post.lookup('xxxxxxx', places).valid,false);
// Once the broadcast arrives the actual local areas replace the city fallback.
const split = [{id:1310401,postalRanges:[[1600010,1600019]]},
               {id:1310402,postalRanges:[[1600020,1600029]]}];
assert.deepEqual(post.lookup('1600022',split).matches,[split[1]]);
console.log('Municipality search OK:', places.length);
