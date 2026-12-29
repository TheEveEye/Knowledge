export const reportStyle = `
:root{color-scheme:light;--text:#142f37;--line:#d5dedf;--soft:#506871;--green:#006256}
*{box-sizing:border-box}
body{margin:0;background:#f3f5f2;color:var(--text);font:16px/1.53 -apple-system,BlinkMacSystemFont,"Helvetica Neue",sans-serif}
main{width:min(1100px,100%);margin:0 auto;padding:52px 5% 90px}
h1,h2,h3,p{margin:0 0 .7em}
h1,h2{font-family:Georgia,serif;letter-spacing:-.03em;line-height:1.04;font-weight:500}
h1{font-size:clamp(2.6rem,6vw,4.4rem);margin:.24em 0}
h2{font-size:clamp(2rem,4vw,2.9rem);margin:.3em 0}
h3{margin-top:1.7em;font-size:1.15rem}
.intro{color:var(--green);font-size:1.08rem;font-weight:600}
.tag{color:var(--green);letter-spacing:.065em;text-transform:uppercase;font:bold .75rem/1.7 ui-monospace,monospace}
.note,small{font-size:.875rem;color:var(--soft)}
.guide{margin:1.55em 0 1em;padding:1.15em 1.4em;background:#e6eeea;border-radius:12px}
.guide h3{margin:0 0 .55em;font-size:1em}.guide ul{padding:0;list-style:none;margin:0}
.guide li{margin:.23em 0;font-size:.92em}.guide b{display:inline-block;min-width:15.5em}
.guide a{display:inline-block}.guide b,summary,small{overflow-wrap:anywhere}.problem{color:#8e341c}.tag,h2,p,aside,li,th{overflow-wrap:anywhere}
.deltas{display:flex;flex-wrap:wrap;gap:.45em;font-size:.86rem}
.deltas span{padding:.25em .6em;border-radius:6px;background:white}
.deltas span b{min-width:0;margin-inline-start:.35em;font-variant-numeric:tabular-nums}
a,summary{color:var(--green);text-underline-offset:.2em;cursor:pointer;font-weight:600}
a.back{float:right;font-size:.86rem}
.scroll{overflow:auto;background:white;border-radius:14px;border:1px solid var(--line);margin:2em 0 .9em}
table{border-collapse:collapse;font-variant-numeric:tabular-nums;width:100%;font-size:.9rem}
td,th{padding:.48rem .7rem;border-bottom:1px solid #e8edeb;text-align:center;min-width:120px}
thead th,.rubric th{background:#e5efeb;vertical-align:bottom;padding-block:1.1em}
.compare-help{margin:1.6em 0 .55em}.compare-help+.scroll{margin-top:0}
th:first-child{text-align:left;position:sticky;left:0;background:white;min-width:160px}
tbody+tbody{border-top:2px solid #7e9f9e}
.s0{background:#fee4da;color:#842a0f}.s1{background:#fff4d8;color:#654707}
.s2{background:#ddf0e8;color:#105947}.snull{color:#60757b}
section{margin-top:3rem;padding:clamp(18px,4vw,45px);border:1px solid var(--line);border-radius:18px;background:white}
.task{font-size:1.14rem}.learner .tag{color:#865327}
li{margin-bottom:.75rem}ul{padding-left:1.2em}
aside{background:#eaf3f0;padding:.85rem 1.1rem;border-left:3px solid #458c78;margin-top:.7rem;font-size:.94rem}
article{border-top:1px solid var(--line);padding:19px 0;display:grid;grid-template-columns:130px minmax(0,1fr);gap:14px;scroll-margin-top:12px}
article:target{background:#fff9e2}article p{margin-bottom:.28em}
details{margin-top:.7em}summary{font-size:.9rem}details>p{margin-top:.6em}
img{display:block;width:min(100%,520px);height:auto;border:1px solid var(--line);border-radius:12px;margin:12px 0}
@media(max-width:640px){main{padding-top:28px}.guide b{display:block;min-width:0}.guide{padding:1em}.guide li{margin:.7em 0}article{display:block}.tag{margin-bottom:.5em}th:first-child{min-width:135px}td,th{padding:.42rem .65rem}}
@media print{body{background:white}main{padding:0}section{break-before:page}article{break-inside:avoid}img{max-width:260px}}
`;
