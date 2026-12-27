import { EventEmitter } from 'node:events'
/** Tells open screens that something changed. Carries no student data. */
export const bus = new EventEmitter().setMaxListeners(500)
export const changed = (topic = 'data') => bus.emit('msg', { type: 'changed', topic })
export const endSessions = (match: { user?: number; device?: number }, why: string) => bus.emit('msg', { type: 'ended', ...match, why })
