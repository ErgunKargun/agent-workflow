import { pair, route } from './route.mjs';

// The host owns session creation, permissions and evidence. No model names are shell commands.
function verify(actual, expected) {
  if (actual?.harness !== expected.harness || actual?.model !== expected.model) {
    throw new Error('The host could not supply the selected harness and model');
  }
}

export async function orchestrate(host, { task, workflow, project, environment = workflow?.environment }) {
  if (typeof task !== 'string' || !task.trim()) throw new Error('Missing task');
  const orchestrator = pair(await host.chooseCoordinator());
  const main = await host.connect(orchestrator);
  verify(main.identity, orchestrator);
  const { workers, roles } = await main.chooseWorkers();
  const session = { orchestrator, workers, roles, environment };
  function selected(role) {
    const live = workflow?.settings();
    return route(role, session, live ? live.project : project, live?.overrides);
  }
  const coordinator = selected('orchestrator');
  let busy = false;
  async function delegate(role, assignment) {
    if (busy || role === 'orchestrator') throw new Error('Only one worker at a time');
    const request = { ...selected(role), assignment };
    busy = true;
    try {
      // Must enforce the active work item, approvals, permitted paths and tool limits.
      const gate = workflow ? await workflow.gate(role) : null;
      if (gate?.decision === 'deny') throw new Error(gate.reason);
      if (await main.authorize(request, gate) !== true) throw new Error('Workflow gate refused the role');
      const worker = await main.connect({ harness: request.harness, model: request.model });
      verify(worker.identity, request);
      const report = await worker.run(request);
      verify(report.identity, request);
      if (await main.record(request, report) !== true) throw new Error('Unverified worker report');
      return report;
    } finally {
      busy = false;
    }
  }
  return main.run({ ...coordinator, task, delegate, session });
}
