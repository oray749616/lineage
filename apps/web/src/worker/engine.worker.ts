import { loadCoreGameData } from '@lineage/game-data';
import { EngineWorkerHost } from './engine-host';
import { GAME_VERSION } from './protocol';
import type { WorkerMessage, WorkerRequest } from './protocol';

const scope: DedicatedWorkerGlobalScope = self as DedicatedWorkerGlobalScope;
const postMessage = (message: WorkerMessage) => scope.postMessage(message);
const host = new EngineWorkerHost({ registry: loadCoreGameData().registry, postMessage, now: Date.now });
scope.onmessage = (event: MessageEvent<WorkerRequest>) => host.handle(event.data);
function tick() {
  scope.setTimeout(tick, host.tick());
}
tick();
postMessage({ type: 'READY', gameVersion: GAME_VERSION });
