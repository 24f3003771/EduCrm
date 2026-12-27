/** One side of a direct browser video call. `exchange` sends one message, or null to only collect new ones. */
export async function connect(caller: boolean, iceServers: RTCIceServer[], exchange: (m: unknown | null) => Promise<any[]>, onStream: (s: MediaStream) => void, onState: (s: string) => void) {
  const media = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
  let over = false, pc: RTCPeerConnection, early: any[] = [], again = 0, work = Promise.resolve()
  const stop = () => { over = true; media.getTracks().forEach(t => t.stop()); pc.close() }
  const send = async (m: unknown) => { for (let n = 0; ; n++) try { return take(await exchange(m)) } catch (e) { if (over || n > 3 || (e as any).status === 404) throw e; await pause(500 * (n + 1)) } }
  const fresh = () => {
    pc?.close(); const p = pc = new RTCPeerConnection({ iceServers }); early = []; media.getTracks().forEach(t => p.addTrack(t, media))
    p.ontrack = e => onStream(e.streams[0]!)
    p.onicecandidate = e => { if (e.candidate && p === pc) void send({ type: 'ice', c: e.candidate.toJSON() }).catch(() => {}) }
    p.onconnectionstatechange = () => { if (p !== pc || over) return; if (p.connectionState === 'connected') again = 0
      if (p.connectionState === 'failed' && again++ < 3) { onState('connecting'); if (caller) take([{ type: 'retry' }]) } else onState(p.connectionState) }
  }
  const offer = async () => { await pc.setLocalDescription(await pc.createOffer({ iceRestart: true })); void send({ type: 'offer', sdp: pc.localDescription!.sdp }).catch(() => {}) }
  const add = (c: any) => pc.addIceCandidate(c).catch(() => {}) // one left over from an earlier try does no harm
  const one = async (m: any) => {
    if (m.type === 'bye') { stop(); onState('ended') }
    // A student who opens the page again is a new connection, so the old one is dropped.
    else if (m.type === 'hello' && caller) { if (pc.localDescription) fresh(); await offer() }
    else if (m.type === 'retry') await offer()
    else if (m.type === 'offer' || m.type === 'answer') { await pc.setRemoteDescription(m); for (const c of early.splice(0)) await add(c); if (m.type === 'offer') { await pc.setLocalDescription(await pc.createAnswer()); void send({ type: 'answer', sdp: pc.localDescription!.sdp }).catch(() => {}) } }
    else if (m.type === 'ice') { if (pc.remoteDescription) await add(m.c); else early.push(m.c) }
  }
  // One message at a time, in order, so a set-up step is never overtaken by the next.
  const take = (list: any[]) => { for (const m of list) work = work.then(() => (over ? undefined : one(m))).catch(e => console.warn('Video:', e?.message)) }
  fresh()
  void (async () => {
    if (!caller) await send({ type: 'hello' }).catch(() => { stop(); onState('failed') })
    // A short network drop does not end the call. Only a closed session, or 20 seconds without the server, does.
    for (let lost = 0; !over;) { try { take(await exchange(null)); lost = 0 } catch (e) { if (!over && ((e as any).status === 404 || ++lost > 20)) { stop(); onState('ended') } } await pause(lost ? 1000 : 700) }
  })()
  return { media, stop }
}
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))
