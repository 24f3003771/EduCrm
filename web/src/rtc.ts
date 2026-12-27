/** One side of a direct browser video call. `exchange` sends one message, or null to only collect new ones. */
export async function connect(caller: boolean, iceServers: RTCIceServer[], exchange: (m: unknown | null) => Promise<any[]>, onStream: (s: MediaStream) => void, onState: (s: string) => void) {
  const media = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
  const pc = new RTCPeerConnection({ iceServers }); let over = false; const early: any[] = []
  media.getTracks().forEach(t => pc.addTrack(t, media))
  pc.ontrack = e => onStream(e.streams[0]!)
  pc.onconnectionstatechange = () => onState(pc.connectionState)
  const handle = async (list: any[]) => { for (const m of list) {
    if (m.type === 'bye') { stop(); onState('ended') }
    else if (m.type === 'hello' && caller) { await pc.setLocalDescription(await pc.createOffer({ iceRestart: true })); await send({ type: 'offer', sdp: pc.localDescription!.sdp }) }
    else if (m.type === 'offer' || m.type === 'answer') { await pc.setRemoteDescription(m); for (const c of early.splice(0)) await pc.addIceCandidate(c); if (m.type === 'offer') { await pc.setLocalDescription(await pc.createAnswer()); await send({ type: 'answer', sdp: pc.localDescription!.sdp }) } }
    else if (m.type === 'ice') { if (pc.remoteDescription) await pc.addIceCandidate(m.c); else early.push(m.c) } } }
  const send = async (m: unknown) => handle(await exchange(m))
  pc.onicecandidate = e => { if (e.candidate) void send({ type: 'ice', c: e.candidate.toJSON() }).catch(() => {}) }
  const stop = () => { over = true; media.getTracks().forEach(t => t.stop()); pc.close() }
  void (async () => { if (!caller) await send({ type: 'hello' }); while (!over) { try { await handle(await exchange(null)) } catch { if (!over) { stop(); onState('ended') } } await new Promise(r => setTimeout(r, 700)) } })().catch(() => onState('failed'))
  return { media, stop }
}
