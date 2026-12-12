import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { arrangeChart, chartToInputEvents, levelEvents } from '../src/arrange/arrange';
import { LEVEL_CONFIGS } from '../src/arrange/levels';
import { beatTimeAt, barPosition } from '../src/chart/timing';
import { validateChart } from '../src/chart/validate';
import { parseBeats, parseLab } from '../src/eval/annotations';
import { prepareChart } from '../src/play/prepare';
import { PracticeChartError, SNAP_MAX_SEC, buildPracticeChart, gridCheck, practiceAgreement, practiceChord, practiceEvents, practiceGrid, snapEvents, type TimeMap } from '../src/eval/practice-chart';

const recording = { source: 'youtube' as const, id: 'abcdefghijk', title: 'Song', artist: 'Band' };

/** 4/4 at 120 bpm in annotation time: a one-beat pickup at 0.5 s, then downbeats every 2 s from 1.0 s. */
function beatFile(bars: number, pickup = true): string {
  const lines: string[] = [];
  if (pickup) lines.push('0.500 4');
  for (let b = 0; b < bars; b++) for (let k = 0; k < 4; k++) lines.push(`${(1 + 2 * b + 0.5 * k).toFixed(3)} ${k + 1}`);
  return lines.join('\n');
}

const LAB = ['0.000 1.000 N', '1.000 3.000 C', '3.000 5.000 A:min/b7', '5.000 6.000 F:maj7', '6.000 7.000 F:maj7', '7.000 9.000 X', '9.000 11.000 G:7', '11.000 12.000 N'].join('\n');

describe('practiceChord', () => {
  it('uses the evaluator symbol and flags labels whose symbol names other notes', () => {
    expect(practiceChord('A:min/b7')).toEqual({ chord: 'Am/G', kind: 'exact' });
    expect(practiceChord('A:min7(*5,b6)')).toEqual({ chord: 'Am7(#5)', kind: 'exact' });
    expect(practiceChord('A:min(*5)')).toEqual({ chord: 'Am', kind: 'simplified', notes: { added: ['E'], dropped: [] } });
    expect(practiceChord('N')).toEqual({ chord: 'N', kind: 'exact' });
    expect(practiceChord('X')).toEqual({ chord: 'N', kind: 'unknown-as-N' });
    expect(() => practiceChord('C:weird')).toThrow(PracticeChartError);
  });
});

describe('practiceEvents', () => {
  it('maps segment starts through offset and rate, merges repeats and keeps the whole annotated stretch', () => {
    const map: TimeMap = { offsetSec: 0.25, rate: 1.001 };
    const { events, coverage, labels } = practiceEvents(parseLab(LAB), map, 100);
    const m = (t: number) => Math.round((0.25 + 1.001 * t) * 1000) / 1000;
    expect(events.map((e) => [e.startSec, e.chord])).toEqual([
      [m(0), 'N'],
      [m(1), 'C'],
      [m(3), 'Am/G'],
      [m(5), 'Fmaj7'],
      [m(7), 'N'],
      [m(9), 'G7'],
      [m(11), 'N'],
    ]);
    expect(events.every((e) => e.source === 'manual' && e.confidence === 1)).toBe(true);
    expect(coverage).toEqual([{ fromSec: m(0), toSec: m(12) }]);
    expect(labels.find((l) => l.label === 'X')).toMatchObject({ chord: 'N', kind: 'unknown-as-N', sec: 2.002 });
    expect(labels.find((l) => l.label === 'F:maj7')?.sec).toBeCloseTo(2.002, 3);
  });

  it('starts segments mapped before 0 s at 0 s and cuts at the upload end', () => {
    const { events, coverage } = practiceEvents(parseLab(LAB), { offsetSec: -1.5, rate: 1 }, 8);
    expect(events.map((e) => [e.startSec, e.chord])).toEqual([
      [0, 'C'],
      [1.5, 'Am/G'],
      [3.5, 'Fmaj7'],
      [5.5, 'N'],
      [7.5, 'G7'],
    ]);
    expect(coverage).toEqual([{ fromSec: 0, toSec: 8 }]);
  });

  it('refuses a map that leaves no overlap with the upload', () => {
    expect(() => practiceEvents(parseLab(LAB), { offsetSec: 50, rate: 1 }, 20)).toThrow(PracticeChartError);
  });
});

describe('practiceGrid', () => {
  it('starts the grid at the first downbeat, maps it and keeps every downbeat on a bar start', () => {
    const map: TimeMap = { offsetSec: 0.1, rate: 1 };
    const g = practiceGrid(parseBeats(beatFile(6)), map);
    expect(g.droppedLeadBeats).toBe(1);
    expect(g.timing).toMatchObject({ bpm: 120, beatsPerBar: 4, beatUnit: 4, firstDownbeatSec: 1.1 });
    expect(g.timing.beatTimes).toHaveLength(24);
    for (let b = 0; b < 6; b++) {
      const sec = 1.1 + 2 * b;
      expect(barPosition(g.timing, sec + 1e-6)).toMatchObject({ bar: b, beatInBar: 0 });
    }
    // The pickup before the first downbeat is extrapolated at the grid tempo.
    expect(beatTimeAt(g.timing, -1)).toBeCloseTo(0.6, 6);
  });

  it('spreads a short bar evenly so later downbeats stay on their annotated times', () => {
    // Bars of 4, 2 (at 3.0 s, ends at 4.0 s) and 4 beats, then a final bar of one beat.
    const text = ['1.0 1', '1.5 2', '2.0 3', '2.5 4', '3.0 1', '3.5 2', '4.0 1', '4.5 2', '5.0 3', '5.5 4', '6.0 1'].join('\n');
    const g = practiceGrid(parseBeats(text), { offsetSec: 0, rate: 1 });
    expect(g.irregularBars).toEqual([{ atSec: 3, beats: 2 }]);
    expect(g.timing.beatTimes).toEqual([1, 1.5, 2, 2.5, 3, 3.25, 3.5, 3.75, 4, 4.5, 5, 5.5, 6]);
    expect(barPosition(g.timing, 4.0001)).toMatchObject({ bar: 2, beatInBar: 0 });
    expect(barPosition(g.timing, 6.0001)).toMatchObject({ bar: 3, beatInBar: 0 });
  });

  it('skips bars whose downbeat maps before 0 s and refuses beats without positions', () => {
    const g = practiceGrid(parseBeats(beatFile(4, false)), { offsetSec: -1.5, rate: 1 });
    expect(g.timing.beatTimes?.[0]).toBe(1.5);
    expect(g.droppedLeadBeats).toBe(4);
    expect(() => practiceGrid(parseBeats('1.0\n1.5\n2.0'), { offsetSec: 0, rate: 1 })).toThrow(PracticeChartError);
  });
});

describe('buildPracticeChart', () => {
  it('passes the chart validator, keeps its bar phase in the play view and agrees with the annotation', () => {
    const map: TimeMap = { offsetSec: 0.1, rate: 1 };
    const segs = parseLab(LAB);
    const grid = practiceGrid(parseBeats(beatFile(6)), map);
    const { chart } = buildPracticeChart({ segs, map, mediaDurationSec: 30, recording, timing: grid.timing, createdAt: '2026-11-15T00:00:00.000Z', tool: 'test', note: 'synthetic' });
    const v = validateChart(JSON.parse(JSON.stringify(chart)));
    expect(v.errors).toEqual([]);
    expect(v.warnings).toEqual([]);
    expect(chart.provenance).toMatchObject({ createdBy: 'manual', createdAt: '2026-11-15T00:00:00.000Z', tool: 'test' });
    expect(chart.provenance.note).toMatch(/^synthetic Chord changes moved to the nearest half beat .*\(0 moved, .*6 already on it; 1 kept as annotated\)\.$/);
    expect(prepareChart(chart).phaseShifted).toBe(false);
    const a = practiceAgreement(chart, segs, map);
    expect(a.exact).toBe(1);
    expect(a.evaluatedSec).toBeCloseTo(12, 2);
    expect(a.unknownAsNoChordSec).toBeCloseTo(2, 2);
    expect(a.mismatches).toEqual([]);
  });

  it('reports a chart that disagrees with the annotation', () => {
    const map: TimeMap = { offsetSec: 0, rate: 1 };
    const segs = parseLab(LAB);
    const { chart } = buildPracticeChart({ segs, map, mediaDurationSec: 30, recording, timing: { bpm: 120, beatsPerBar: 4, firstDownbeatSec: 1 }, createdAt: 'x', tool: 't', note: 'n' });
    chart.events[1] = { ...chart.events[1], chord: 'D' };
    const a = practiceAgreement(chart, segs, map);
    expect(a.exact).toBeCloseTo(10 / 12, 3);
    expect(a.mismatches).toEqual([{ fromSec: 1, toSec: 3, chart: 'D', annotation: 'C' }]);
  });
});

/** Two-beat chords whose annotated starts sit a few hundredths of a second off the beats (120 bpm). */
const LAB_JITTER = ['0.000 0.960 N', '0.960 1.990 C', '1.990 2.950 G', '2.950 3.980 A:min', '3.980 4.960 F', '4.960 6.000 C', '6.000 7.000 N'].join('\n');

describe('snapEvents', () => {
  const timing = { bpm: 120, beatsPerBar: 4, firstDownbeatSec: 1, beatTimes: Array.from({ length: 16 }, (_, i) => 1 + 0.5 * i) };
  const ev = (startSec: number, chord: string) => ({ startSec, chord, confidence: 1, source: 'manual' as const });

  it('moves changes to the nearest half beat within min(0.15 s, 1/4 beat) and keeps the rest as annotated', () => {
    const events = [ev(0.5, 'N'), ev(0.97, 'C'), ev(2.27, 'G'), ev(3.2, 'Am'), ev(4.0, 'F'), ev(5.04, 'C')];
    const { events: out, stats } = snapEvents(events, timing, [{ fromSec: 0.5, toSec: 9 }]);
    // 0.5 is the coverage start (kept), 4.0 is already on the grid, 3.2 goes to the half beat 3.25.
    expect(out.map((e) => e.startSec)).toEqual([0.5, 1, 2.25, 3.25, 4, 5]);
    expect(stats).toMatchObject({ moved: 4, onGrid: 1, kept: 1, maxAbsShiftSec: 0.05 });
    expect(stats.meanShiftSec).toBeCloseTo((0.03 - 0.02 + 0.05 - 0.04) / 4, 3);
  });

  it('does not move a change farther than the limit, out of coverage or past a neighbour', () => {
    const slow = { bpm: 60, beatsPerBar: 4, firstDownbeatSec: 1, beatTimes: Array.from({ length: 12 }, (_, i) => 1 + i) };
    // 0.2 s off at 60 bpm: more than SNAP_MAX_SEC although within a quarter beat.
    expect(snapEvents([ev(1, 'N'), ev(2.2, 'C')], slow, [{ fromSec: 1, toSec: 9 }]).events[1].startSec).toBe(2.2);
    expect(SNAP_MAX_SEC).toBe(0.15);
    // Two changes with the same nearest grid point: the second stays.
    const close = snapEvents([ev(0.5, 'N'), ev(1.98, 'C'), ev(2.04, 'G')], timing, [{ fromSec: 0.5, toSec: 9 }]);
    expect(close.events.map((e) => e.startSec)).toEqual([0.5, 2, 2.04]);
    // A target past the coverage end stays where it was.
    expect(snapEvents([ev(0.5, 'N'), ev(2.96, 'C')], timing, [{ fromSec: 0.5, toSec: 2.99 }]).events[1].startSec).toBe(2.96);
  });
});

describe('practice charts in the beginner view', () => {
  it('keeps two-beat chords that were annotated slightly off the beats instead of merging them', () => {
    const map: TimeMap = { offsetSec: 0.1, rate: 1 };
    const segs = parseLab(LAB_JITTER);
    const grid = practiceGrid(parseBeats(beatFile(6)), map);
    const minBeats = LEVEL_CONFIGS.beginner.minChordBeats;
    expect(minBeats).toBe(2);
    // As annotated, G and F measure 1.92 and 1.96 beats and fold into the chord before them.
    const raw = { ...buildPracticeChart({ segs, map, mediaDurationSec: 30, recording, timing: grid.timing, createdAt: 'x', tool: 't', note: 'n' }).chart };
    raw.events = practiceEvents(segs, map, 30).events;
    expect(levelEvents(chartToInputEvents(raw), raw.timing, LEVEL_CONFIGS.beginner).map((e) => e.chord)).toEqual(['N', 'C', 'Am', 'C', 'N']);
    const { chart, snap } = buildPracticeChart({ segs, map, mediaDurationSec: 30, recording, timing: grid.timing, createdAt: 'x', tool: 't', note: 'n' });
    expect(snap).toMatchObject({ moved: 5, kept: 1 });
    expect(chart.events.map((e) => [e.startSec, e.chord])).toEqual([
      [0.1, 'N'],
      [1.1, 'C'],
      [2.1, 'G'],
      [3.1, 'Am'],
      [4.1, 'F'],
      [5.1, 'C'],
      [6.1, 'N'],
    ]);
    expect(levelEvents(chartToInputEvents(chart), chart.timing, LEVEL_CONFIGS.beginner)).toHaveLength(7);
    const a = arrangeChart(chart, { level: 'beginner', capo: 0 });
    expect(a.events.filter((e) => e.change?.codes.includes('merge'))).toEqual([]);
    // The chord order is the annotation's: away from its boundaries the chart agrees everywhere.
    expect(practiceAgreement(chart, segs, map).exact).toBeLessThan(1);
    expect(practiceAgreement(chart, segs, map, 0.005, SNAP_MAX_SEC).exact).toBe(1);
  });
});

describe('gridCheck', () => {
  it('measures the distance of grid beats to the nearest tracked beat inside the tracked range', () => {
    const tracker = Array.from({ length: 20 }, (_, i) => 1 + 0.5 * i);
    const grid = [0.2, ...tracker.map((t, i) => t + (i % 2 ? -0.1 : 0.02))];
    const c = gridCheck(grid, tracker)!;
    expect(c.compared).toBe(20);
    expect(c.within70ms).toBe(0.5);
    expect(c.medianSignedSec).toBeCloseTo(0.04, 6);
    const late = gridCheck(tracker.map((t) => t + 0.08), tracker)!;
    expect(late).toMatchObject({ medianAbsSec: 0.08, medianSignedSec: -0.08, within70ms: 0 });
    expect(gridCheck(grid, tracker.slice(0, 5))).toBeNull();
  });
});

describe('scripts/practice-charts.mjs', () => {
  it('writes a valid chart and a provenance sidecar, and refuses a weak time map', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'practice-charts-'));
    try {
      mkdirSync(path.join(dir, 'ann/ds'), { recursive: true });
      writeFileSync(path.join(dir, 'ann/ds/song.lab'), LAB);
      writeFileSync(path.join(dir, 'ann/ds/song.txt'), beatFile(6));
      const dataset = { name: 'Synthetic', folder: 'ds', page: 'p', attribution: 'a', licence: 'l' };
      const song = (id: string) => ({ id, title: 'Song', artist: 'Band', release: 'r', dataset: 'ds', chords: 'song.lab', beats: 'song.txt' });
      writeFileSync(path.join(dir, 'songs.json'), JSON.stringify({ datasets: { ds: dataset }, songs: [song('s1'), song('s2')] }));
      const entry = { songList: path.join(dir, 'songs.json'), offsetSec: 0.1, rate: 1, mediaDurationSec: 30, alignMethod: 'beats', alignStrength: 'strong' };
      writeFileSync(
        path.join(dir, 'maps.json'),
        JSON.stringify({
          source: { results: [{ songList: entry.songList, charts: path.join(dir, 'fit') }] },
          songs: [{ ...entry, id: 's1', youtubeId: 'abcdefghijk' }, { ...entry, id: 's2', youtubeId: 'bcdefghijkl', alignMethod: 'chord-boundaries', alignStrength: 'weak' }],
        }),
      );
      // The auto chart the map was fitted on: beats 0.01 s after the annotated ones.
      mkdirSync(path.join(dir, 'fit'));
      writeFileSync(path.join(dir, 'fit/abcdefghijk.json'), JSON.stringify({ timing: { beatTimes: Array.from({ length: 24 }, (_, i) => 1.11 + 0.5 * i) } }));
      const runTo = (out: string, ...ids: string[]) =>
        spawnSync(process.execPath, ['scripts/practice-charts.mjs', '--out', out, '--annotations', path.join(dir, 'ann'), '--captures', path.join(dir, 'none'), '--maps', path.join(dir, 'maps.json'), ...ids], { encoding: 'utf8' });
      const run = (...ids: string[]) => runTo(path.join(dir, 'out'), ...ids);
      // The --maps file given is the one named in the note and the sidecar (not the default maps file).
      const mapsFile = path.join(dir, 'maps.json');
      const mapsName = mapsFile.startsWith(homedir() + path.sep) ? `~/${path.relative(homedir(), mapsFile)}` : mapsFile;
      const ok = run('abcdefghijk');
      expect(ok.status, ok.stderr).toBe(0);
      expect(ok.stdout).toContain('주석 일치 100.00%');
      const chart = JSON.parse(readFileSync(path.join(dir, 'out/abcdefghijk.json'), 'utf8'));
      expect(validateChart(chart).errors).toEqual([]);
      expect(chart.recording).toEqual(recording);
      expect(chart.timing.beatTimes[0]).toBe(1.1);
      expect(chart.provenance.note).toContain(`media = 0.1000 + 1.000000 x annotation time (${mapsName}, beats alignment, strong).`);
      expect(chart.provenance.note).not.toContain('recognition-dev-maps');
      const side = JSON.parse(readFileSync(path.join(dir, 'out/abcdefghijk.provenance.json'), 'utf8'));
      expect(side.timeMap.from).toBe(mapsName);
      expect(side.grid).toMatchObject({ kind: 'annotation-beats', beatsPerBar: 4, bpm: 120, droppedLeadBeats: 1 });
      expect(side.agreement.exact).toBe(1);
      expect(side.timingCheck).toBeNull();
      expect(side.timingCheckFitChart).toMatchObject({ compared: 23, medianAbsSec: 0.01, medianSignedSec: 0.01, within70ms: 1 });
      expect(chart.provenance.note).toContain('vs the beats of the stored auto chart the map was fitted on (fit): median 0.010 s, 100.00% within 0.07 s');
      expect(side.snap).toMatchObject({ moved: 0, onGrid: 6, kept: 1 });
      expect(side.agreementAwayFromBoundaries).toMatchObject({ toleranceSec: 0.15, exact: 1 });
      expect(side.beginnerView).toEqual({ minChordBeats: 2, chords: 7, afterMerge: 7, shorterThanMin: 0, justUnderMin: 0 });
      const weak = run('s2');
      expect(weak.status).toBe(1);
      expect(weak.stderr).toContain("'weak'(chord-boundaries)");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses an output folder or file inside the repository, symlinks resolved, before writing', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'practice-charts-'));
    const repo = process.cwd();
    const tag = `.practice-out-test-${process.pid}-${Date.now()}`;
    const targets = [path.join(repo, `${tag}-dir`), path.join(repo, `${tag}-link`), path.join(repo, `${tag}.json`)];
    try {
      const run = (out: string) =>
        spawnSync(process.execPath, ['scripts/practice-charts.mjs', '--out', out, '--maps', path.join(dir, 'missing.json'), 'abcdefghijk'], { encoding: 'utf8' });
      // Directly inside, through a symlink to an existing folder, and through a dangling symlink.
      symlinkSync(path.join(repo, 'docs'), path.join(dir, 'to-docs'));
      symlinkSync(targets[1], path.join(dir, 'dangling'));
      for (const out of [targets[0], path.join(dir, 'to-docs'), path.join(dir, 'to-docs', 'sub'), path.join(dir, 'dangling')]) {
        const r = run(out);
        expect(r.status, out).toBe(1);
        expect(r.stderr).toContain('저장소 안에는 쓰지 않아요');
      }
      expect(existsSync(targets[0])).toBe(false);
      expect(existsSync(targets[1])).toBe(false);
      expect(existsSync(path.join(repo, 'docs', 'sub'))).toBe(false);
      // An output file that is a symlink into the repository is refused too.
      const out = path.join(dir, 'out');
      mkdirSync(out);
      symlinkSync(targets[2], path.join(out, 'abcdefghijk.json'));
      const ann = path.join(dir, 'ann/ds');
      mkdirSync(ann, { recursive: true });
      writeFileSync(path.join(ann, 'song.lab'), LAB);
      writeFileSync(path.join(ann, 'song.txt'), beatFile(6));
      writeFileSync(path.join(dir, 'songs.json'), JSON.stringify({ datasets: { ds: { name: 'S', folder: 'ds', page: 'p', attribution: 'a', licence: 'l' } }, songs: [{ id: 's1', title: 'Song', artist: 'Band', release: 'r', dataset: 'ds', chords: 'song.lab', beats: 'song.txt' }] }));
      writeFileSync(path.join(dir, 'maps.json'), JSON.stringify({ songs: [{ id: 's1', youtubeId: 'abcdefghijk', songList: path.join(dir, 'songs.json'), offsetSec: 0.1, rate: 1, mediaDurationSec: 30, alignMethod: 'beats', alignStrength: 'strong' }] }));
      const r = spawnSync(process.execPath, ['scripts/practice-charts.mjs', '--out', out, '--annotations', path.join(dir, 'ann'), '--captures', path.join(dir, 'none'), '--maps', path.join(dir, 'maps.json'), 'abcdefghijk'], { encoding: 'utf8' });
      expect(r.status).toBe(1);
      expect(r.stderr).toContain('저장소 안에는 쓰지 않아요');
      expect(existsSync(targets[2])).toBe(false);
      expect(existsSync(path.join(out, 'abcdefghijk.provenance.json'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      for (const t of targets) rmSync(t, { recursive: true, force: true });
    }
  });

  it('resolves an output symlink the way the filesystem does: a directory link before a later ".." (review beginner-merge-r1 F1)', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'practice-guard-'));
    try {
      const repo = path.join(dir, 'repo');
      mkdirSync(path.join(repo, 'docs'), { recursive: true });
      const outside = path.join(dir, 'outside');
      mkdirSync(path.join(outside, 'out'), { recursive: true });
      // bridge -> repo/docs, and a dangling output file whose target is bridge/../abcdefghijk.json:
      // lexically that is outside/abcdefghijk.json, but the filesystem follows bridge first and lands in repo.
      symlinkSync(path.join(repo, 'docs'), path.join(outside, 'bridge'));
      const file = path.join(outside, 'out', 'abcdefghijk.json');
      symlinkSync(`${outside}${path.sep}bridge${path.sep}..${path.sep}abcdefghijk.json`, file);
      const script = new URL('../scripts/practice-charts.mjs', import.meta.url).href;
      const probe = `const m = await import(${JSON.stringify(script)});
        const refused = (p) => { try { m.assertOutsideRepo(p, ${JSON.stringify(repo)}); return false; } catch (e) { return /저장소 안에는 쓰지 않아요/.test(e.message); } };
        console.log(JSON.stringify({ target: m.realTarget(${JSON.stringify(file)}), refused: refused(${JSON.stringify(file)}), plain: refused(${JSON.stringify(path.join(outside, 'ok.json'))}) }));`;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      const out = JSON.parse(r.stdout.trim());
      expect(out.target).toBe(path.join(realpathSync(repo), 'abcdefghijk.json'));
      expect(out.refused).toBe(true);
      expect(out.plain).toBe(false);
      expect(existsSync(path.join(repo, 'abcdefghijk.json'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a letter-case alias of the repository and never writes through a hard link (review beginner-merge-r2 R2-F1)', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'practice-guard-'));
    try {
      const repo = path.join(dir, 'repo');
      mkdirSync(path.join(repo, 'docs'), { recursive: true });
      writeFileSync(path.join(repo, 'x.json'), 'orig\n');
      const outside = path.join(dir, 'outside');
      mkdirSync(outside);
      linkSync(path.join(repo, 'x.json'), path.join(outside, 'abcdefghijk.json'));
      const caseInsensitive = existsSync(path.join(dir, 'REPO'));
      const script = new URL('../scripts/practice-charts.mjs', import.meta.url).href;
      const probe = `const m = await import(${JSON.stringify(script)});
        const refused = (p) => { try { m.assertOutsideRepo(p, ${JSON.stringify(repo)}); return false; } catch (e) { return /저장소 안에는 쓰지 않아요/.test(e.message); } };
        m.writeReplacing(${JSON.stringify(path.join(outside, 'abcdefghijk.json'))}, 'new\\n');
        console.log(JSON.stringify({ alias: refused(${JSON.stringify(path.join(dir, 'REPO', 'out', 'abcdefghijk.json'))}), aliasDocs: refused(${JSON.stringify(path.join(dir, 'Repo', 'Docs'))}), plain: refused(${JSON.stringify(path.join(outside, 'ok.json'))}) }));`;
      const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      const out = JSON.parse(r.stdout.trim());
      if (caseInsensitive) {
        expect(out.alias).toBe(true);
        expect(out.aliasDocs).toBe(true);
      }
      expect(out.plain).toBe(false);
      // The hard-linked output was replaced, not written through: the repository file is unchanged.
      expect(readFileSync(path.join(repo, 'x.json'), 'utf8')).toBe('orig\n');
      expect(readFileSync(path.join(outside, 'abcdefghijk.json'), 'utf8')).toBe('new\n');
      expect(existsSync(path.join(repo, 'out'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('defaults its folders to ~/Work/vibe-guitar/audio and follows VIBE_GUITAR_AUDIO_DIR', () => {
    const script = new URL('../scripts/practice-charts.mjs', import.meta.url).href;
    const probe = `const m = await import(${JSON.stringify(script)});
      const home = '/h/someone';
      console.log(JSON.stringify({
        name: m.AUDIO_DIR_ENV,
        unset: m.audioDir({}, home),
        blank: m.audioDir({ VIBE_GUITAR_AUDIO_DIR: '  ' }, home),
        abs: m.audioDir({ VIBE_GUITAR_AUDIO_DIR: '/data/vg-audio' }, home),
        tilde: m.audioDir({ VIBE_GUITAR_AUDIO_DIR: '~/elsewhere/audio' }, home),
        args: m.parseArgs(['abcdefghijk'], { VIBE_GUITAR_AUDIO_DIR: '/data/vg-audio' }),
        realHome: m.audioDir({}) === ${JSON.stringify(path.join(homedir(), 'Work/vibe-guitar/audio'))},
      }));`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout.trim());
    expect(out.name).toBe('VIBE_GUITAR_AUDIO_DIR');
    expect(out.unset).toBe(path.join('/h/someone', 'Work/vibe-guitar/audio'));
    expect(out.blank).toBe(out.unset);
    expect(out.abs).toBe(path.resolve('/data/vg-audio'));
    expect(out.tilde).toBe(path.join('/h/someone', 'elsewhere/audio'));
    expect(out.realHome).toBe(true);
    expect(out.args.out).toBe(path.join(path.resolve('/data/vg-audio'), 'practice-charts'));
    expect(out.args.annotations).toBe(path.join(path.resolve('/data/vg-audio'), 'annotations/data'));
    expect(out.args.captures).toBe(path.join(path.resolve('/data/vg-audio'), 'captures'));
  });
});
