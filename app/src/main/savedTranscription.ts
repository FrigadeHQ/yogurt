import type { LocalAsr } from '../shared/localAsr'
import type { Store } from './store'
import { isPhoneDraft, phoneDraftReplaced, phoneLanguage } from './companion/phoneImport'
import type { Track } from './capture'
import type { RecordedOptions } from './asr'
import type { TranscriptionState } from '../shared/transcription'
import { whisperLanguage, type Spoken } from '../shared/spoken'

/** One queue for uploaded audio and saved recordings. Stopping never deletes either. */
export function createSavedTranscriptions(d: {
  store: Store; ready: () => boolean; recording: () => boolean
  /** its live transcript is still being finished: reading the saved recording now would race it (#127) */
  live?: (id: string) => boolean
  tracks: (id: string) => Promise<Partial<Record<Track,AsyncIterable<Float32Array>>>>
  transcribe: (id: string, tracks: Partial<Record<Track,AsyncIterable<Float32Array>>>, options: RecordedOptions) => Promise<boolean>
  draft?: (id:string) => void
  changed: (id: string,replaced?:boolean) => void; summarize: (id: string) => void
  /** a recording's transcript is whole (new, or put in place of the old one): whether or not a summary follows */
  transcribed?: (id: string) => void
}) {
  let running: { id:string; abort:AbortController; stopped:boolean; settled:Promise<void> } | undefined
  // Only a one-off request can send audio. A restart or retry uses the built-in reader.
  const localReads = new Map<string, LocalAsr>()
  const resuming = new Set<string>()
  let draining=false, quitting=false
  const set=(id:string,state:TranscriptionState)=>{if(d.store.meeting(id)){d.store.updateMeeting(id,{transcriptionState:state});d.changed(id)}}
  const stopped=(id:string)=>{if(d.store.meeting(id)?.transcriptionAgain){d.store.cancelTranscriptionReplacement(id);d.draft?.(id);d.changed(id)}else set(id,'stopped')}
  const pump=async()=>{
    if(draining||quitting)return
    draining=true
    /** a meeting held back only by its live transcript: waiting for it is not progress to reschedule on */
    let heldByLive=false
    try {
      // Keep live writes untouched until the recorder and its last words have settled.
      for (const meeting of d.store.languageRereads()) {
        if (resuming.has(meeting.id) || d.live?.(meeting.id)) { heldByLive=true; continue }
        d.store.beginTranscriptionReplacement(meeting.id)
        d.store.updateMeeting(meeting.id,{transcriptionPending:true,transcriptionState:'queued'})
        d.changed(meeting.id)
      }
      // a waiting label on a meeting whose transcript got done some other way would stay up for good (#127)
      for(const id of d.store.clearFinishedTranscriptionStates())d.changed(id)
      for(const meeting of d.store.untranscribedMeetings()) {
        if(quitting)break
        const id=meeting.id
        const current=d.store.meeting(id)
        if(!current||current.trashedAt!=null||['manual','stopped','error','preparing','done'].includes(current.transcriptionState??''))continue
        if(resuming.has(id)||d.live?.(id)){heldByLive=true;continue}
        if(d.recording()){set(id,'waiting-recording');continue}
        if(!d.ready()){set(id,'waiting-model');continue}
        const localAsr = meeting.transcriptionAgain && localReads.get(id)
        localReads.delete(id)
        let settle!: () => void
        const settled = new Promise<void>(resolve => { settle = resolve })
        const job={id,abort:new AbortController(),stopped:false,settled};running=job;set(id,'transcribing')
        try {
          const tracks=await d.tracks(id)
          if(!Object.keys(tracks).length)throw new Error('No saved audio')
          const segments=meeting.transcriptionAgain?d.store.transcriptionDraft(id):d.store.segments(id,{hidden:true})
          const fromMs:Partial<Record<Track,number>>={}
          for(const segment of segments)fromMs[segment.track]=Math.max(fromMs[segment.track]??0,segment.endMs)
          // An explicit re-read keeps its chosen language, including Auto, across waits and restarts.
          const language=current.transcriptionSpoken ? whisperLanguage(current.transcriptionSpoken) ?? null : phoneLanguage(current)
          const complete=await d.transcribe(id,tracks,{signal:job.abort.signal,fromMs,...(localAsr?{localAsr}:{}),...(language!==undefined?{language}:{}),...(meeting.transcriptionAgain?{save:segs=>{d.store.addTranscriptionDraft(id,segs);d.draft?.(id)}}:{})})
          if(!d.store.meeting(id)||d.store.meeting(id)?.trashedAt!=null)continue
          if(job.abort.signal.aborted){if(job.stopped)stopped(id);else set(id,d.recording()?'waiting-recording':'queued');continue}
          if(!complete)throw new Error('Saved transcription incomplete')
          if(meeting.transcriptionAgain&&!d.store.transcriptionDraft(id).some(line=>!line.hidden&&line.text.trim())){d.store.cancelTranscriptionReplacement(id);d.changed(id);continue}
          if(meeting.transcriptionAgain)d.store.commitTranscriptionDraft(id)
          else d.store.updateMeeting(id,{transcriptionPending:false,transcriptionDeferred:false,transcriptionState:'done'})
          d.changed(id,!!meeting.transcriptionAgain)
          d.transcribed?.(id)
          // Replacing a transcript must not overwrite an existing or edited summary.
          // a phone recording's draft notes are rewritten once, by this computer's notes model
          const phoneDraft=isPhoneDraft(d.store.meeting(id))
          if(phoneDraft)phoneDraftReplaced(d.store,id)
          if(!meeting.summaryManual && (phoneDraft||(!meeting.transcriptionAgain && meeting.transcriptionDeferred)||!d.store.notes(id).enhanced?.trim()))d.summarize(id)
        } catch(error) {
          if(d.store.meeting(id)){if(job.stopped)stopped(id);else set(id,job.abort.signal.aborted?'queued':'error')}
          if(!job.abort.signal.aborted)console.error('Saved transcription failed',id,error)
        } finally { if(running===job)running=undefined;settle() }
      }
    } finally {draining=false;if(!quitting&&!heldByLive&&!d.recording()&&d.ready()&&d.store.untranscribedMeetings().some(m=>m.transcriptionState==='queued'))queueMicrotask(()=>void pump())}
  }
  return {
    async start(id:string,again=false,spoken?:Spoken,localAsr?:LocalAsr) {
      const meeting=d.store.meeting(id)
      if(!meeting||meeting.trashedAt!=null||resuming.has(id)||running?.id===id||meeting.state==='prepared')return false
      if (localAsr && (!again || spoken !== undefined || meeting.state === 'recording' || d.live?.(id))) return false
      localReads.delete(id)
      if(spoken!==undefined) {
        if(!again)return false
        d.store.updateMeeting(id,{transcriptionSpoken:spoken})
        if(meeting.state==='recording'||d.live?.(id)){d.changed(id);void pump();return true}
      } else if(meeting.state==='recording')return false
      if(again)d.store.beginTranscriptionReplacement(id)
      if (localAsr) localReads.set(id, localAsr)
      d.store.updateMeeting(id,{transcriptionPending:true,transcriptionState:'queued'});d.changed(id);void pump();return true
    },
    stop(id:string) {
      localReads.delete(id)
      const meeting=d.store.meeting(id)
      if(!meeting||resuming.has(id)||!meeting.transcriptionPending||meeting.state==='recording')return
      if(running?.id===id){running.stopped=true;running.abort.abort();return}
      stopped(id)
    },
    suspendForResume(id:string) {
      localReads.delete(id)
      resuming.add(id)
      const job = running?.id === id ? running : undefined
      job?.abort.abort()
      return { settled: job?.settled ?? Promise.resolve(), release() { resuming.delete(id); void pump() } }
    },
    pause(){running?.abort.abort()},
    shutdown(){quitting=true;running?.abort.abort()},
    resume(){quitting=false;void pump()},
    pump,
    owns:(id:string)=>running?.id===id,
  }
}
