import { oc } from './contract';
import { snapshotSchema } from './snapshot';

/** A route that changes something. BAD_REQUEST is MEGAcmd refusing, with what it said. */
export const change = oc.output(snapshotSchema).errors({ BAD_REQUEST: {} });
