import assert from 'node:assert/strict';
import { formatAudioTimestamp as format, parseAudioTimestamp as parse, validAudioTimestamp as valid } from '../lib/audio-timestamp';
for (const [seconds, text] of [[0.14, '00:00.14'], [443.4, '07:23.40'], [435.03, '07:15.03'], [446.4, '07:26.40'], [434.89, '07:14.89'], [59.9996, '01:00.00'], [3600, '60:00.00'], [1.234, '00:01.234']] as const) {
  assert.equal(format(seconds), text);
  assert.equal(parse(text), Math.round(seconds * 1000) / 1000);
}
assert.equal(parse('7:15.03'), 435.03);
for (const text of ['', '7:', '7:60.00', '-1:00', '7:15.0001', 'NaN', '435.03']) assert.equal(parse(text), null);
assert.equal(valid(435.03, .24, 446.4), true);
assert.equal(valid(447, .24, 446.4), false);
assert.equal(valid(.2, .24, 446.4), false);
assert.equal(valid(null, 0), false);
console.log('PASS: timestamp formatting, parsing, rounding, bounds and trim examples');
