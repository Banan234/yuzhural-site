import { parentPort, workerData } from 'node:worker_threads';
import { previewCableSkuBatch } from '../cableSkuImage.js';

parentPort.postMessage(await previewCableSkuBatch(workerData));
