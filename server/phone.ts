// One door to the phone service. Exotel is used when it is set up, otherwise Twilio.
import * as exotel from './exotel.ts'
import * as twilio from './twilio.ts'

const forCalls = exotel.on ? exotel : twilio, forSms = exotel.smsOn ? exotel : twilio
export const callOn = forCalls.on, smsOn = exotel.smsOn || twilio.on
/** Twilio's ids start with CA or SM, so calls made before a change of service are still followed. */
const owner = (id: string) => (/^(CA|SM)/.test(id) && twilio.on ? twilio : exotel.on ? exotel : twilio)
export const call = (desk: string, student: string) => forCalls.call(desk, student)
export const sms = (to: string, text: string) => forSms.sms(to, text)
export const callState = (id: string): Promise<{ state: string; seconds: number | null }> => owner(id).callState(id)
export const smsState = (id: string) => owner(id).smsState(id)
export async function check() { await forCalls.check(); if (smsOn && (forSms as unknown) !== forCalls) await forSms.check() }
