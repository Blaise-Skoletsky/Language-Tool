// Shows how many people downloaded the app, from the counts GitHub keeps for each file of a release.
// Each release has the installer twice. People get the one without a number, and installed apps update with the numbered one,
// so updates don't look like new people. Installed apps also read latest.yml when they look for an update.
const REPO = 'Blaise-Skoletsky/Language-Tool';

export function count(releases) {
  return releases.filter((r) => !r.draft).map((r) => {
    const sum = (test) => r.assets.filter((a) => test(a.name)).reduce((n, a) => n + a.download_count, 0);
    return { version: r.tag_name, date: r.published_at.slice(0, 10), people: sum((n) => /-Setup\.exe$/.test(n)), updates: sum((n) => /-Setup-.*\.exe$/.test(n)), checks: sum((n) => n === 'latest.yml') };
  });
}

if (import.meta.main) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=100`);
  if (!res.ok) throw new Error(`GitHub answered ${res.status}. It allows 60 questions an hour, so try again later.`);
  const rows = count(await res.json());
  if (!rows.length) console.log('There is no release yet.');
  else {
    console.table(rows);
    console.log(`${rows.reduce((n, r) => n + r.people, 0)} downloads by people. One person can download more than once.`);
    console.log('"updates" counts requests by installed apps, and one update can be several. "checks" grows while people keep the app open.');
  }
}
