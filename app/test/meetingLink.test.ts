import { describe, expect, it } from 'vitest'
import { linkInArgs, linkRoute, linkedMeeting, meetingLink, registersLinks } from '../src/main/meetingLink'

const ID = '3f2b8c1e-5a47-4d09-9c1b-7e2a6f0d4b11'

describe('a link to a meeting', () => {
  it('is yogurt://meeting/<id>, and reads back to the same id', () => {
    expect(meetingLink(ID)).toBe(`yogurt://meeting/${ID}`)
    expect(linkedMeeting(meetingLink(ID))).toBe(ID)
    // an uploaded file's meeting has a token for an id, not a UUID
    expect(linkedMeeting('yogurt://meeting/aB3_x-9')).toBe('aB3_x-9')
  })

  it('names no meeting when it is anything but exactly that', () => {
    for (const link of [
      '', 'yogurt:', 'yogurt://', 'yogurt://meeting', 'yogurt://meeting/', `yogurt:meeting/${ID}`, `yogurt:/meeting/${ID}`, `yogurt:///meeting/${ID}`,
      // other schemes, hosts and actions
      `https://meeting/${ID}`, `file://meeting/${ID}`, `yogurt-audio://meeting/${ID}`, `YOGURT://meeting/${ID}`, `yogurt://Meeting/${ID}`,
      `yogurt://note/${ID}`, `yogurt://settings`, `yogurt://record/${ID}`, `yogurt://meeting.evil.example/${ID}`, `yogurt://user:pw@meeting/${ID}`, `yogurt://meeting:80/${ID}`,
      // more than an id
      `yogurt://meeting/${ID}/`, `yogurt://meeting/${ID}/delete`, `yogurt://meeting//${ID}`, `yogurt://meeting/${ID}?record=1`, `yogurt://meeting/${ID}#stop`,
      `yogurt://meeting/${ID} --hidden`, ` yogurt://meeting/${ID}`, `yogurt://meeting/${ID}\n`, `yogurt://meeting/${ID}\0`,
      // paths and encodings
      'yogurt://meeting/..', 'yogurt://meeting/../settings', 'yogurt://meeting/..%2Fsettings', 'yogurt://meeting/%2e%2e', `yogurt://meeting/${ID}%00`, 'yogurt://meeting/a%20b',
      'yogurt://meeting/a\\b', 'yogurt://meeting/a.b', 'yogurt://meeting/mötet', 'yogurt://meeting/<script>',
      // too long for an id
      `yogurt://meeting/${'a'.repeat(65)}`, `yogurt://meeting/${'a'.repeat(1_000_000)}`,
    ]) expect(linkedMeeting(link), JSON.stringify(link.slice(0, 80))).toBeNull()
  })

  it('goes to the meeting when there is one, and to the meeting list otherwise', () => {
    const there = (id: string) => id === ID
    expect(linkRoute(meetingLink(ID), there)).toBe(`/note/${ID}`)
    expect(linkRoute(meetingLink('gone'), there)).toBe('')
    expect(linkRoute('yogurt://settings', there)).toBe('')
    expect(linkRoute(`yogurt://meeting/${ID}/../../settings`, there)).toBe('')
    // a bad link is never looked up
    expect(linkRoute('yogurt://meeting/../x', () => { throw new Error('looked up') })).toBe('')
  })

  it('is found among the arguments Windows and Linux start Yogurt with', () => {
    expect(linkInArgs(['C:\\Yogurt\\Yogurt.exe', meetingLink(ID)])).toBe(meetingLink(ID))
    expect(linkInArgs(['/opt/yogurt', '--no-sandbox', 'yogurt://anything else'])).toBe('yogurt://anything else')
    expect(linkInArgs(['/opt/yogurt', 'YOGURT://meeting/x'])).toBe('YOGURT://meeting/x')
    expect(linkInArgs(['/opt/yogurt', '--hidden', '--started-by=ai-app'])).toBeUndefined()
    expect(linkInArgs(['/opt/yogurt', '--url=yogurt://meeting/x', '/home/me/yogurt:notes'])).toBeUndefined()
  })
})

describe('registering yogurt:// with the system', () => {
  const installed = { packaged: true, fake: false, profile: false, appImage: false }
  it('is done by the installed app on Windows and by the Linux AppImage; a Mac reads it from the app itself', () => {
    expect(registersLinks({ ...installed, platform: 'win32' })).toBe(true)
    expect(registersLinks({ ...installed, platform: 'linux', appImage: true })).toBe(true)
    expect(registersLinks({ ...installed, platform: 'linux' })).toBe(false)
    expect(registersLinks({ ...installed, platform: 'darwin' })).toBe(false)
  })
  it('never while developing, testing or on a separate profile, so links keep opening the installed Yogurt', () => {
    for (const platform of ['win32', 'linux']) {
      expect(registersLinks({ ...installed, appImage: true, platform, packaged: false })).toBe(false)
      expect(registersLinks({ ...installed, appImage: true, platform, fake: true })).toBe(false)
      expect(registersLinks({ ...installed, appImage: true, platform, profile: true })).toBe(false)
    }
  })
})
