#!/usr/bin/env python3
"""Build detection-coverage.html: which Sigma rules the agentic loop sees.

Every rule in SigmaHQ's core rule set (the `rules` folder) is sorted by the log
it reads, into four buckets:

  caught    the loop sees the same request, error or query the rule reads
  mirrored  sign-in rules for an identity provider; the loop makes the same
            call for the app's own users
  watching  audit logs of the systems the loop acts on
  outside   everything that never passes through the loop

Usage:
  python3 -I tools/sigma_coverage.py /path/to/sigma [--out detection-coverage.html] [--body-out FILE]

The Sigma checkout is read as data only (yaml.safe_load).
"""
import argparse
import base64
import collections
import html
import os
import subprocess
import sys

import yaml

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(HERE)

FRAMEWORKS = {'django', 'jvm', 'nodejs', 'python', 'ruby', 'spring', 'sql', 'velocity'}
LOOP_ACTS_ON = {'github', 'bitbucket', 'kubernetes'}


def load_rules(root):
    rows = []
    for d, _, files in os.walk(os.path.join(root, 'rules')):
        for f in sorted(files):
            if not f.endswith('.yml'):
                continue
            path = os.path.join(d, f)
            with open(path, encoding='utf-8') as fh:
                docs = [x for x in yaml.safe_load_all(fh) if isinstance(x, dict)]
            if not docs:
                continue
            r = docs[0]
            ls = r.get('logsource') or {}
            author = r.get('author') or 'unknown'
            if isinstance(author, list):
                author = ', '.join(str(a) for a in author)
            rows.append({
                'path': os.path.relpath(path, root).replace(os.sep, '/'),
                'title': str(r.get('title') or f),
                'level': str(r.get('level') or 'unrated'),
                'author': str(author),
                'desc': ' '.join(str(r.get('description') or '').split()),
                'cat': ls.get('category'), 'prod': ls.get('product'), 'svc': ls.get('service'),
            })
    return sorted(rows, key=lambda r: r['path'])


def classify(r):
    """Return (bucket, group, label for the log the rule reads)."""
    parts = r['path'].split('/')
    top, sub = parts[1], parts[2]
    if top == 'web' and sub == 'webserver_generic':
        return 'caught', 'request', 'web server access log'
    if top == 'web' and sub == 'product':
        return 'caught', 'crash', f"{(r['svc'] or 'web server').capitalize()} error log"
    if top == 'application' and sub in FRAMEWORKS:
        names = {'django': 'Django', 'jvm': 'JVM', 'nodejs': 'Node.js', 'python': 'Python', 'ruby': 'Ruby on Rails',
                 'spring': 'Spring', 'sql': 'SQL', 'velocity': 'Velocity'}
        return 'caught', 'errors', f'{names[sub]} application log'
    if top == 'category' and sub == 'database':
        return 'caught', 'db', 'database query log'
    if top == 'identity':
        names = {'okta': 'Okta', 'onelogin': 'OneLogin', 'cisco_duo': 'Cisco Duo'}
        return 'mirrored', names.get(sub, sub), f'{names.get(sub, sub)} log'
    if top == 'cloud' and sub == 'azure' and r['svc'] == 'signinlogs':
        return 'mirrored', 'Azure sign-in logs', 'Azure sign-in log'
    if top == 'cloud' and sub == 'azure' and r['svc'] == 'riskdetection':
        return 'mirrored', 'Azure Identity Protection', 'Azure Identity Protection'
    if top == 'cloud' and sub in ('aws', 'gcp', 'azure'):
        names = {'aws': 'AWS', 'gcp': 'Google Cloud', 'azure': 'Azure activity, audit and PIM logs'}
        return 'watching', names[sub], ''
    if top == 'application' and sub in LOOP_ACTS_ON:
        names = {'github': 'GitHub audit log', 'bitbucket': 'Bitbucket audit log', 'kubernetes': 'Kubernetes'}
        return 'watching', names[sub], ''
    names = {
        ('windows', None): 'Windows', ('linux', None): 'Linux', ('macos', None): 'macOS',
        ('network', None): 'Network devices, DNS and Zeek', ('web', 'proxy_generic'): 'Outbound web proxy',
        ('cloud', 'm365'): 'Microsoft 365', ('application', 'opencanary'): 'OpenCanary honeypot',
        ('application', 'rpc_firewall'): 'RPC Firewall', ('category', 'antivirus'): 'Antivirus',
    }
    return 'outside', names.get((top, sub)) or names.get((top, None)) or f'{top}/{sub}', ''


E = html.escape

# Small hand-drawn marks used in the loop's notes.
MARK = {
    'ok': '<svg class="mk mk-ok" viewBox="0 0 24 22" aria-label="yes"><path d="M2 12 9 19 22 2"/></svg>',
    'no': '<svg class="mk mk-no" viewBox="0 0 22 22" aria-label="no"><path d="M3 3 19 19M19 3 3 19"/></svg>',
    'warn': '<svg class="mk mk-warn" viewBox="0 0 10 22" aria-label="warning"><path d="M5 2V13M5 19V19.5"/></svg>',
}


def note(lines):
    out = ['<div class="loopnote"><p class="loopnote-h"><svg viewBox="0 0 64 30" aria-hidden="true"><path d="M32 15C24 4 6 2 6 15s18 11 26 0c8-11 26-13 26 0s-18 11-26 0z"/></svg>the loop’s notes</p><ul>']
    for q, a, m in lines:
        tail = (f'<span class="a">{E(a)}</span>' if a else '') + (MARK[m] if m else '')
        out.append(f'<li><span class="q">{E(q)}</span>' + (f' <span class="aw">{tail}</span>' if tail else '') + '</li>')
    out.append('</ul></div>')
    return ''.join(out)


def rule_row(r, commit, reads):
    lvl = r['level']
    cls = {'critical': 'hi', 'high': 'hi', 'medium': 'mid'}.get(lvl, 'lo')
    url = f"https://github.com/SigmaHQ/sigma/blob/{commit}/{r['path']}"
    return (f'<li class="rule" data-t="{E((r["title"] + " " + r["desc"]).lower(), quote=True)}">'
            f'<div class="rule-h"><a class="rule-t" href="{E(url, quote=True)}">{E(r["title"])}</a>'
            f'<span class="lvl lvl-{cls}">{E(lvl)}</span></div>'
            f'<p class="rule-d">{E(r["desc"])}</p>'
            f'<p class="rule-m">Reads the {E(reads)} · Sigma rule by {E(r["author"])}</p></li>')


CAUGHT_GROUPS = [
    ('request', 'Attack strings in the request', 'at request time',
     'These rules search the web server’s access log for tell-tale strings: injection payloads, traversal paths, scanner user agents, webshell calls. The loop reads the URL, query string and user agent of every request before any code runs, so it meets the same strings first.',
     [('in the URL?', 'an injection string', 'no'), ('sent by?', 'a scanning tool', 'warn'), ('refuse, and log it', '', None)]),
    ('errors', 'Errors thrown while a request is handled', 'at request time',
     'These rules watch application logs for the exceptions that appear when someone is probing for a way in. In this pattern the loop is the caller: it runs the team’s code in a sandbox, so the exception comes straight back to it, together with the request that caused it.',
     [('what failed?', 'a template error', 'warn'), ('caused by the input?', 'yes', 'no'), ('stop, and report it', '', None)]),
    ('db', 'Queries sent to the database', 'at request time',
     'This rule reads the database’s query log for statements used in reconnaissance, bulk export or destruction. The loop is the database’s only client and writes every query itself, so the question is asked before the query exists.',
     [('drop a table?', 'nobody asked', 'no'), ('do not run it', '', None)]),
    ('crash', 'Web server crashes', 'from the logs it reads',
     'These rules read the web server’s error log for crashing worker processes. The loop does not see these in a request. It sees them the way the rule does, in the logs it already reads to keep the site up, and it can act on them.',
     [('workers are crashing', '', 'warn'), ('since the last release?', 'yes', 'ok'), ('roll it back', '', 'ok')]),
]

FEATURED = ['New Country', 'Unfamiliar Sign-In Properties', 'Atypical Travel', 'Impossible Travel', 'Anonymous IP Address',
            'Password Spray Activity', 'Okta User Session Start Via An Anonymising Proxy Service']

WATCH_WHY = {
    'AWS': 'A cloud account the site may run in.',
    'Google Cloud': 'A cloud account the site may run in.',
    'Azure activity, audit and PIM logs': 'A cloud account the site may run in, and its admin roles.',
    'GitHub audit log': 'Where the team pushes code and the loop runs it.',
    'Bitbucket audit log': 'The same, for teams that host code there.',
    'Kubernetes': 'Where deployments and rollbacks land.',
}

CSS = r"""
/* Layout: a sketchbook page. One hand-drawn bar splits Sigma's rules four ways; the caught rules follow as plain lists beside the loop's handwritten notes. */
:root {
  --paper: #ffffff; --ink: #1e1e1e; --soft: #495057; --faint: #6c757d; --line: #dee2e6; --wash: #f1f3f5; --grey: #ced4da;
  --blue: #1971c2; --blue-fill: #a5d8ff; --blue-wash: #e7f5ff; --green: #2f9e44; --red: #c92a2a; --orange: #d9480f;
  --display: "Instrument Serif", Georgia, "Times New Roman", serif;
  --body: Inter, "Helvetica Neue", Arial, sans-serif;
  --hand: Excalifont, "Segoe Print", "Comic Sans MS", cursive;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --paper: #15181b; --ink: #e9ecef; --soft: #c1c7cd; --faint: #9aa2aa; --line: #343a40; --wash: #1f2327; --grey: #495057;
  --blue: #74c0fc; --blue-fill: #1b4a75; --blue-wash: #16283a; --green: #69db7c; --red: #ff8787; --orange: #ffa94d; color-scheme: dark } }
:root[data-theme="dark"] {
  --paper: #15181b; --ink: #e9ecef; --soft: #c1c7cd; --faint: #9aa2aa; --line: #343a40; --wash: #1f2327; --grey: #495057;
  --blue: #74c0fc; --blue-fill: #1b4a75; --blue-wash: #16283a; --green: #69db7c; --red: #ff8787; --orange: #ffa94d; color-scheme: dark }

* { box-sizing: border-box }
body { background: var(--paper); color: var(--ink); font: 16px/1.6 var(--body); margin: 0 }
.page { max-width: 1040px; margin: 0 auto; padding-block: 56px 80px;
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)) }
a { color: var(--blue) } a:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid var(--blue); outline-offset: 3px }
h1, h2 { font-family: var(--display); font-weight: 400; line-height: 1.08; text-wrap: balance; margin: 0 }
h1 { font-size: clamp(2.4rem, 6vw, 4rem) } h2 { font-size: clamp(1.8rem, 4vw, 2.5rem) }
h3 { font: 400 1.45rem/1.25 var(--hand); margin: 0 }
p { margin: 0 } .lead { font-size: 1.15rem; color: var(--soft); max-width: 62ch }
.eyebrow { font: 400 1.15rem var(--hand); color: var(--blue); margin-bottom: 12px }
header { display: grid; gap: 20px }
.num { font-family: var(--display); font-variant-numeric: tabular-nums; line-height: 1 }

/* the split */
.split-wrap { margin-top: 48px; display: grid; gap: 22px }
.split { display: flex; height: 54px; border: 2.5px solid var(--ink); border-radius: 255px 14px 225px 14px / 14px 225px 14px 255px; overflow: hidden }
.seg { min-width: 7px; border-right: 2px solid var(--ink) } .seg:last-child { border-right: 0 }
.seg-caught { background: var(--blue) } .seg-mirrored { background: var(--blue-fill) } .seg-watching { background: var(--grey) }
.seg-outside { background: repeating-linear-gradient(-55deg, transparent 0 9px, var(--line) 9px 10.5px) }
.legend { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 28px; list-style: none; margin: 0; padding: 0 }
.legend a { display: grid; gap: 6px; color: inherit; text-decoration: none }
.legend .num { font-size: 3.2rem } .legend b { font: 400 1.2rem/1.2 var(--hand); display: flex; gap: 8px; align-items: center }
.legend span.what { color: var(--soft); font-size: .93rem; line-height: 1.45 }
.sw { width: 18px; height: 18px; border: 2px solid var(--ink); border-radius: 5px 7px 4px 8px; flex: none }
.legend a:hover b { color: var(--blue) }

section { margin-top: 88px; display: grid; gap: 28px }
.sec-h { display: grid; gap: 14px; max-width: 68ch } .sec-h p { color: var(--soft) }
.count { font: 400 1.15rem var(--hand); color: var(--blue) }

.filter { display: flex; gap: 12px; align-items: center; flex-wrap: wrap }
.filter input { font: inherit; color: var(--ink); background: var(--paper); border: 2px solid var(--ink); border-radius: 12px 16px 11px 17px / 16px 11px 17px 12px; padding: 9px 14px; width: min(100%, 340px) }
.filter label { font: 400 1.1rem var(--hand) } .filter output { color: var(--faint); font-size: .9rem }

.group { display: grid; grid-template-columns: minmax(0, 320px) minmax(0, 1fr); gap: 36px; padding-top: 28px; border-top: 2px dashed var(--line) }
.group-side { display: grid; gap: 16px; align-content: start; align-self: start; position: sticky; top: calc(env(safe-area-inset-top, 0px) + 24px) } .group-side p { color: var(--soft); font-size: .96rem }
.tag { font: 400 1rem var(--hand); color: var(--faint) }
.loopnote { background: var(--blue-fill); border: 2.5px solid var(--blue); border-radius: 26px 30px 24px 32px / 30px 24px 32px 26px; padding: 16px 20px 18px; font-family: var(--hand); color: var(--blue) }
.loopnote-h { display: flex; gap: 10px; align-items: center; font-size: 1rem; opacity: .9; margin-bottom: 8px }
.loopnote-h svg { width: 34px; height: 16px; fill: none; stroke: currentColor; stroke-width: 3.2; stroke-linecap: round }
.loopnote ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; font-size: 1.12rem; line-height: 1.3 }
.loopnote .aw { white-space: nowrap }
.loopnote .a { color: var(--ink) }
.mk { width: 17px; height: 17px; margin-left: 8px; vertical-align: -2px; fill: none; stroke-width: 3.4; stroke-linecap: round; stroke-linejoin: round }
.mk-ok { stroke: var(--green) } .mk-no { stroke: var(--red) } .mk-warn { stroke: var(--orange); width: 8px }

.rules { list-style: none; margin: 0; padding: 0; display: grid; align-content: start; min-width: 0 }
.rule { padding: 14px 0; border-bottom: 1px solid var(--line); display: grid; align-content: start; gap: 4px; min-width: 0 }
.rule:first-child { padding-top: 0 } .rule:last-child { border-bottom: 0 }
.rule-h { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap }
.rule-t { font-weight: 600; color: var(--ink); text-decoration: none } .rule-t:hover { color: var(--blue); text-decoration: underline }
.rule-d { color: var(--soft); font-size: .95rem; overflow-wrap: anywhere } .rule-m { color: var(--faint); font-size: .82rem; overflow-wrap: anywhere }
.lvl { font-size: .72rem; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; padding: 1px 8px; border-radius: 99px; border: 1.5px solid currentColor }
.lvl-hi { color: var(--red) } .lvl-mid { color: var(--orange) } .lvl-lo { color: var(--faint) }

details { border-top: 2px dashed var(--line); padding-top: 18px } summary { cursor: pointer; font: 400 1.2rem var(--hand) }
details .rules { margin-top: 18px }
.tbl-wrap { overflow-x: auto } table { border-collapse: collapse; width: 100%; min-width: 420px }
th, td { text-align: left; padding: 10px 14px 10px 0; border-bottom: 1px solid var(--line); vertical-align: top }
th { font: 400 1.05rem var(--hand); color: var(--faint) } td.n, th.n { text-align: right; font-variant-numeric: tabular-nums; padding-right: 28px; white-space: nowrap }
td.why { color: var(--soft); font-size: .95rem }
.caveats { list-style: none; margin: 0; padding: 0; display: grid; gap: 18px; max-width: 68ch }
.caveats b { font: 400 1.2rem var(--hand); display: block; margin-bottom: 2px } .caveats li { color: var(--soft) }
footer { margin-top: 88px; padding-top: 24px; border-top: 2.5px solid var(--ink); color: var(--faint); font-size: .88rem; display: grid; gap: 8px; max-width: 78ch }
code { font: .86em ui-monospace, "SF Mono", Menlo, Consolas, monospace; background: var(--wash); padding: 1px 6px; border-radius: 4px; overflow-wrap: anywhere }
@media (max-width: 780px) { .legend { grid-template-columns: repeat(2, minmax(0, 1fr)) } .group { grid-template-columns: minmax(0, 1fr); gap: 20px } .group-side { position: static } section { margin-top: 64px } }
@media (max-width: 420px) { .legend { grid-template-columns: minmax(0, 1fr) } .legend .num { font-size: 2.6rem } }
"""

JS = r"""
(function () {
  var input = document.getElementById('rule-filter'), out = document.getElementById('rule-filter-count');
  var rules = Array.prototype.slice.call(document.querySelectorAll('.rule'));
  function apply() {
    var q = input.value.trim().toLowerCase(), shown = 0;
    rules.forEach(function (li) { var hit = !q || li.getAttribute('data-t').indexOf(q) !== -1; li.hidden = !hit; if (hit) shown++; });
    if (q) document.querySelectorAll('details').forEach(function (d) { d.open = true; });
    out.textContent = q ? shown + ' of ' + rules.length + ' listed rules match' : rules.length + ' rules listed below';
  }
  input.addEventListener('input', apply); apply();
})();
"""


def build(rows, commit, date):
    buckets = collections.defaultdict(list)
    for r in rows:
        b, g, reads = classify(r)
        r['group'], r['reads'] = g, reads
        buckets[b].append(r)
    total = len(rows)
    n = {b: len(buckets[b]) for b in ('caught', 'mirrored', 'watching', 'outside')}
    assert sum(n.values()) == total
    fmt = lambda x: f'{x:,}'
    inline = sum(1 for r in buckets['caught'] if r['group'] != 'crash')

    o = []
    o.append('<main class="page">')
    o.append('<header><p class="eyebrow">The Intelligent App · detection coverage</p>'
             '<h1>Which detection rules does the loop catch?</h1>'
             f'<p class="lead">A detection rule reads a log after something has happened and raises an alert. In the intelligent app, every request passes through the agentic loop before anything happens. This page takes all {fmt(total)} rules in SigmaHQ’s core rule set and sorts each one by the log it reads.</p></header>')

    legend = [
        ('caught', 'Caught by the loop', 'The loop sees the same request, error or query before the log line exists.'),
        ('mirrored', 'Same judgment, other users', 'Sign-in rules for staff accounts. The loop makes the same call for the app’s own users.'),
        ('watching', 'Now watching the loop', 'Audit logs of the cloud, code and cluster the loop acts on.'),
        ('outside', 'Never reaches the loop', 'Laptops, servers, network gear and office tools.'),
    ]
    label = ', '.join(f'{n[b]} {name.lower()}' for b, name, _ in legend)
    o.append(f'<div class="split-wrap"><div class="split" role="img" aria-label="{E(fmt(total))} rules: {E(label)}">')
    for b, _, _ in legend:
        o.append(f'<span class="seg seg-{b}" style="flex:{n[b]} 0 0"></span>')
    o.append('</div><ul class="legend">')
    for b, name, what in legend:
        o.append(f'<li><a href="#{b}"><span class="num">{fmt(n[b])}</span><b><span class="sw seg-{b}"></span>{E(name)}</b><span class="what">{E(what)}</span></a></li>')
    o.append('</ul></div>')

    # caught
    o.append(f'<section id="caught"><div class="sec-h"><p class="count">{n["caught"]} of {fmt(total)} rules</p><h2>Caught by the loop</h2>'
             f'<p>For {inline} of these, the loop is handling the request when the event happens, so it can refuse before any harm is done. The other {n["caught"] - inline} it sees afterwards, in the same log the rule reads.</p></div>')
    o.append('<div class="filter"><label for="rule-filter">Find a rule</label><input id="rule-filter" type="search" placeholder="injection, travel, okta…" autocomplete="off"><output id="rule-filter-count" for="rule-filter"></output></div>')
    for key, title, when, what, lines in CAUGHT_GROUPS:
        rs = [r for r in buckets['caught'] if r['group'] == key]
        if not rs:
            continue
        o.append(f'<div class="group"><div class="group-side"><div><h3>{E(title)}</h3><p class="tag">{len(rs)} rule{"s" if len(rs) != 1 else ""} · seen {E(when)}</p></div>'
                 f'<p>{E(what)}</p>{note(lines)}</div><ul class="rules">')
        o.extend(rule_row(r, commit, r['reads']) for r in rs)
        o.append('</ul></div>')
    o.append('</section>')

    # mirrored
    by_provider = collections.Counter(r['group'] for r in buckets['mirrored'])
    providers = ', '.join(f'{k} ({v})' for k, v in sorted(by_provider.items(), key=lambda kv: -kv[1]))
    feat = [r for t in FEATURED for r in buckets['mirrored'] if r['title'] == t]
    rest = [r for r in buckets['mirrored'] if r not in feat]
    o.append(f'<section id="mirrored"><div class="sec-h"><p class="count">{n["mirrored"]} of {fmt(total)} rules</p><h2>Same judgment, other users</h2>'
             f'<p>These rules read the sign-in logs of identity providers: {E(providers)}. They protect a company’s staff accounts. The loop never sees those sign-ins, so the rules stay.</p>'
             '<p>What carries over is the judgment. For the app’s own users, the loop makes the same call while it handles the request, using that user’s history from the database. Not every rule here is about sign-in behaviour; the Okta set also covers admin changes.</p></div>')
    o.append('<div class="group"><div class="group-side"><div><h3>The unfamiliar-IP scene, as rules</h3><p class="tag">from the video</p></div>'
             '<p>In the video, a request arrives with Alice’s valid login from an IP address in a country she has not used. The rules on the right describe that same situation for staff sign-ins.</p>'
             + note([('who is asking?', 'alice', 'ok'), ('from where?', 'unknown IP', 'warn'), ('her usual country?', 'no', 'no'), ('ask for proof first', '', None)])
             + '</div><ul class="rules">')
    o.extend(rule_row(r, commit, r['reads']) for r in feat)
    o.append('</ul></div>')
    o.append(f'<details><summary>All {len(rest)} other identity rules</summary><ul class="rules">')
    o.extend(rule_row(r, commit, r['reads']) for r in rest)
    o.append('</ul></details></section>')

    # watching
    by_src = collections.Counter(r['group'] for r in buckets['watching'])
    o.append(f'<section id="watching"><div class="sec-h"><p class="count">{n["watching"]} of {fmt(total)} rules</p><h2>Now watching the loop</h2>'
             '<p>The loop deploys, rolls back and runs the team’s code. Each of those actions lands in an audit log, and these rules read those logs. If the loop is misled or simply wrong, this is where it shows: a rollback nobody expected, a permission changed, a secret read.</p>'
             '<p>None of these are replaced. They become the independent check on the loop.</p></div>'
             '<div class="tbl-wrap"><table><thead><tr><th>Log source</th><th class="n">Rules</th><th>Why it matters here</th></tr></thead><tbody>')
    for k, v in sorted(by_src.items(), key=lambda kv: -kv[1]):
        o.append(f'<tr><td>{E(k)}</td><td class="n">{v}</td><td class="why">{E(WATCH_WHY.get(k, ""))}</td></tr>')
    o.append('</tbody></table></div></section>')

    # outside
    by_src = collections.Counter(r['group'] for r in buckets['outside'])
    o.append(f'<section id="outside"><div class="sec-h"><p class="count">{fmt(n["outside"])} of {fmt(total)} rules</p><h2>Never reaches the loop</h2>'
             f'<p>The loop only sees what comes through the queue. {round(100 * n["outside"] / total)}% of the rule set reads logs from machines and tools that never send it a request, so the pattern changes nothing for them.</p></div>'
             '<div class="tbl-wrap"><table><thead><tr><th>Log source</th><th class="n">Rules</th></tr></thead><tbody>')
    for k, v in sorted(by_src.items(), key=lambda kv: -kv[1]):
        o.append(f'<tr><td>{E(k)}</td><td class="n">{fmt(v)}</td></tr>')
    o.append('</tbody></table></div></section>')

    # caveats
    o.append('<section id="limits"><div class="sec-h"><h2>What this page does not say</h2></div><ul class="caveats">'
             f'<li><b>Seen is not the same as stopped.</b>The loop still has to judge each case correctly. Until that has been measured, keep the {n["caught"]} caught rules running as a backstop and compare what they flag with what the loop did.</li>'
             '<li><b>The sort is by log source, not by rule logic.</b>A rule counts as caught when the loop sees the event the rule reads. Nobody has replayed each rule’s test cases against a running loop.</li>'
             '<li><b>The pattern opens a new way in.</b>A request can try to talk the model into something. The web server rules above look for classic attack strings, not for text written to mislead a model, so that needs detections of its own.</li>'
             '<li><b>Only the core rule set is counted.</b>Sigma’s separate threat-hunting, emerging-threat, compliance and forensics folders are left out.</li></ul></section>')

    o.append(f'<footer><p>Source: <a href="https://github.com/SigmaHQ/sigma/tree/{commit}/rules">SigmaHQ/sigma</a>, the <code>rules</code> folder at commit <code>{commit[:7]}</code> ({date}), {fmt(total)} rules. '
             'Rule titles, descriptions and authors are quoted from the rules, which are released under the <a href="https://github.com/SigmaHQ/Detection-Rule-License">Detection Rule License 1.1</a>. Each title links to its rule.</p>'
             '<p>The four groups, the explanations and the loop’s notes are this project’s own reading. Regenerate with <code>python3 -I tools/sigma_coverage.py /path/to/sigma</code>.</p></footer>')
    o.append('</main>')
    return '\n'.join(o), n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('sigma')
    ap.add_argument('--out', default=os.path.join(REPO, 'detection-coverage.html'))
    ap.add_argument('--body-out', help='also write the page without the document wrapper')
    a = ap.parse_args()

    git = lambda *args: subprocess.run(['git', '-C', a.sigma, *args], capture_output=True, text=True, check=True).stdout.strip()
    commit, date = git('rev-parse', 'HEAD'), git('log', '-1', '--format=%cd', '--date=short')
    rows = load_rules(a.sigma)
    body, n = build(rows, commit, date)

    with open(os.path.join(REPO, 'animation', 'fonts', 'Excalifont-Regular.woff2'), 'rb') as fh:
        font = base64.b64encode(fh.read()).decode()
    head = ('<title>Loop Detection Coverage</title>\n'
            '<meta name="claude:viewport-fit-sides" content="cover">\n'
            '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Inter:wght@400;600&display=swap">\n'
            f'<style>\n@font-face {{ font-family: "Excalifont"; src: url(data:font/woff2;base64,{font}) format("woff2"); font-display: swap }}\n{CSS}</style>\n')
    tail = f'\n<script>{JS}</script>\n'
    with open(a.out, 'w', encoding='utf-8') as fh:
        fh.write('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
                 + head + '</head>\n<body>\n' + body + tail + '</body>\n</html>\n')
    if a.body_out:
        with open(a.body_out, 'w', encoding='utf-8') as fh:
            fh.write(head + body + tail)
    print(f'{len(rows)} rules at {commit[:7]} ({date}):', n)
    print('wrote', a.out)


if __name__ == '__main__':
    sys.exit(main())
