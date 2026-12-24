// What the setup page shows, worked out from the app's list of Forges (forks.mjs, `list`). Apart from
// the page, so it can be tested (test/setup.test.mjs).

/**
 * What to show and do for this list, and for the app's refusal of the last request (or null):
 *   { screen: 'building', fraction, step, line }
 *   { screen: 'choose', again, key, problem }   `key` is the fork to have ticked
 *   { screen: 'start', key }                    it is built: run it
 *   { screen: 'build', key }                    it was chosen before, and this version needs it built again
 */
export function view(list, refused = null) {
  const { build, forks, selected, running } = list;
  const built = build && forks.find(f => f.repo.toLowerCase() === build.repo.toLowerCase() && f.ref === build.ref);
  const again = selected != null;
  if (build?.state === 'building') {
    const { step = 0, steps = 0, label = 'Starting', line = '' } = build;
    return { screen: 'building', again, fraction: steps ? Math.max(0, step - 1) / steps : 0, step: steps ? `Step ${step} of ${steps}: ${label}` : label, line };
  }
  if (refused) return { screen: 'choose', again, key: selected || built?.key || forks[0].key, problem: refused };
  if (build?.state === 'done' && built?.build && !running) return { screen: 'start', key: built.key };
  if (!build && again && !forks.find(f => f.key === selected)?.build) return { screen: 'build', key: selected };
  const problem = !running && build?.state === 'failed' ? build.error : null;
  return { screen: 'choose', again, key: (!running && built?.key) || selected || forks[0].key, problem };
}
