// The setup page: the app shows it when no Forge is built that it can run on, which is so the first time
// it starts. It has the chosen one downloaded and built, then started. view.js decides what it shows.
import { view } from './view.js';

const { forks } = window.gameNight;
const $ = id => document.getElementById(id);
let list = null;
let asked = false;

const picked = () => list.forks.find(f => f.key === new FormData($('choose')).get('forge'));

/** Asks the app for something, once at a time, and shows the list it answers with or why it refused. */
async function ask(request) {
  if (asked) return;
  asked = true;
  let refused = null;
  try { list = await request; } catch (e) { refused = e.message; }
  asked = false;
  if (list) show(refused);
  else showProblem(refused);
}

const run = fork => ask(fork.build ? forks.use(fork.key) : forks.build({ repo: fork.repo, ref: fork.ref }));

function show(refused = null) {
  const v = view(list, refused);
  const fork = key => list.forks.find(f => f.key === key);
  if (v.screen === 'start' || v.screen === 'build') { if (!list.restarting) run(fork(v.key)); return; }
  $('building').hidden = v.screen !== 'building';
  $('choose').hidden = v.screen !== 'choose';
  $('title').textContent = v.screen === 'building' ? 'Setting up Game Night…' : v.again ? 'Choose a Forge' : 'Set up Game Night';
  $('intro').textContent = v.screen === 'building'
    ? `${v.again ? 'This version of Game Night needs Forge built again. ' : ''}It takes a few minutes. Game Night starts when it is done.`
    : "Game Night plays on Forge's rules engine. It downloads Forge and builds it on this computer, once: about 400 MB to download, and a few minutes.";
  if (v.screen === 'building') {
    $('bar').value = v.fraction;
    $('step').textContent = v.step;
    $('line').textContent = v.line;
    return;
  }
  $('forges').replaceChildren(...list.forks.map(f => option(f, f.key === v.key)));
  showProblem(v.problem);
  $('logs').hidden = !v.problem || Boolean(refused);
  nameButton(Boolean(v.problem));
}

/** One Forge to choose. */
function option(fork, checked) {
  const label = document.createElement('label'), input = document.createElement('input');
  const text = document.createElement('span'), name = document.createElement('b'), about = document.createElement('span');
  Object.assign(input, { type: 'radio', name: 'forge', value: fork.key, checked });
  name.textContent = fork.label ?? fork.repo;
  about.textContent = fork.about ?? fork.ref;
  text.append(name, about);
  label.append(input, text);
  return label;
}

function showProblem(text) {
  $('problem').hidden = !text;
  $('problem').textContent = text ?? '';
}

const nameButton = again => { $('start').textContent = picked()?.build ? 'Start' : again ? 'Try again' : 'Download and build'; };

$('forges').addEventListener('change', () => nameButton(false));
$('choose').addEventListener('submit', event => { event.preventDefault(); run(picked()); });
$('stop').addEventListener('click', () => ask(forks.cancel()));
// A list that comes while a request is out is older than its answer, or the same.
forks.onChange(now => { if (!asked) { list = now; show(); } });
ask(forks.list());
