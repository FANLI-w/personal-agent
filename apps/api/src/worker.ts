import { FeedbackWorker } from './feedback-worker.js'
import { processGuard } from './process-guard.js'
import { readConfig } from './config.js'
import { openDatabase,checkDatabase } from './database.js'
import { ExecutionWorker } from './execution-worker.js'
import { ChatWorker } from './chat-worker.js'
import { OpenImWorker } from './openim-worker.js'
import { PersonalFollowupWorker } from './personal-followups.js'
import { AssistantGreetingWorker } from './assistant-greetings.js'
import { AndroidPushWorker } from './android-push-worker.js'
import { AssistantProjectWorker } from './assistant-projects.js'
import { CommunityCatalogWorker } from './community-catalog.js'
import { TaskInvitationWorker } from './task-invitation.js'
import { MemoryCompressionWorker } from './memory-compression-worker.js'
import { TopicCuratorWorker } from './topic-curator-worker.js'
import { ScopedMemoryWorker } from './scoped-memory-worker.js'
import { waitForWorkerDatabase, workerStep } from './worker-database.js'
const config=readConfig()
const releaseProcess=processGuard(config.databasePath);process.once('exit',releaseProcess)
const db=openDatabase(config.databasePath)
// Yield during competing API writes instead of blocking lease timers for 2s.
db.exec('PRAGMA busy_timeout=50')
await waitForWorkerDatabase(() => checkDatabase(db))
let stopping=false
const catalogWorker=new CommunityCatalogWorker(db,config)
let catalogFlight:Promise<unknown>|undefined
let memoryFlight:Promise<unknown>|undefined
let topicFlight:Promise<unknown>|undefined
let scopedMemoryFlight:Promise<unknown>|undefined
let greetingFlight:Promise<boolean|void>|undefined
let pushFlight:Promise<boolean|void>|undefined
const feedbackWorker = new FeedbackWorker(db, config)
let feedbackFlight: Promise<void> | undefined
const stop=()=>{stopping=true;catalogWorker.close()}
process.once('SIGINT',stop);process.once('SIGTERM',stop)
const worker=new ExecutionWorker(db,config)
const chatWorker=new ChatWorker(db,config)
const imWorker=new OpenImWorker(db,config)
const followupWorker=new PersonalFollowupWorker(db,config)
const greetingWorker=new AssistantGreetingWorker(db,config)
const pushWorker = new AndroidPushWorker(db,config)
const projectWorker=new AssistantProjectWorker(db,config)
const invitationWorker=new TaskInvitationWorker(db,config)
const memoryWorker=new MemoryCompressionWorker(db,config)
const topicWorker=new TopicCuratorWorker(db,config)
const scopedMemoryWorker=new ScopedMemoryWorker(db,config)
console.log('B3 worker started; task invitation notices enabled; historical notification kinds remain dormant.')
try {
  do {
    if (!catalogFlight && !stopping) catalogFlight = catalogWorker.tick().catch(() => {
      console.error('Community catalog synchronization failed; prior catalog preserved.')
    }).finally(() => { catalogFlight = undefined })
    if (!memoryFlight && !stopping) memoryFlight = memoryWorker.tick().catch(() => {
      console.error('Assistant memory compression failed; prior memories preserved.')
    }).finally(() => { memoryFlight = undefined })
    if (!topicFlight && !stopping) topicFlight = topicWorker.tick().catch(() => {
      console.error('Assistant topic curation failed; prior topics preserved.')
    }).finally(() => { topicFlight = undefined })
    if (!scopedMemoryFlight && !stopping) scopedMemoryFlight = scopedMemoryWorker.tick().catch(() => {
      console.error('Scoped memory reconciliation failed.')
    }).finally(() => { scopedMemoryFlight = undefined })
    const invitation = await workerStep('INVITATION', () => invitationWorker.tick())
    const reminder = await workerStep('FOLLOWUP', () => followupWorker.tick())
    if (!greetingFlight && !stopping) greetingFlight = workerStep('GREETING', () => greetingWorker.tick()).catch(() => {
      console.error('Assistant greeting worker unavailable.')
    }).finally(() => { greetingFlight = undefined })
    const project = await workerStep('PROJECT', () => projectWorker.tick())
    const chat = await workerStep('CHAT', () => chatWorker.tick())
    const execution = await workerStep('EXECUTION', () => worker.tick())
    if (process.argv.includes('--once')) await greetingFlight
    if ((config.androidFcmCredentialsFile || config.androidJPushCredentialsFile) && !pushFlight && !stopping) pushFlight = workerStep('ANDROID_PUSH', () => pushWorker.tick()).catch(() => {
      console.error('Android assistant push worker unavailable.')
    }).finally(() => { pushFlight = undefined })
    if (process.argv.includes('--once')) await pushFlight
    const im = await workerStep('IM', () => imWorker.tick())
    if (!feedbackFlight && !stopping) feedbackFlight = feedbackWorker.tick().then(() => {}).catch(() => {
      console.error('Assistant feedback worker unavailable')
    }).finally(() => { feedbackFlight = undefined })
    if (!invitation && !reminder && !project && !chat && !execution && !im) await new Promise(resolve => setTimeout(resolve, 1000))
  } while (!stopping && !process.argv.includes('--once'))
} finally { catalogWorker.close(); await Promise.all([catalogFlight, memoryFlight, topicFlight, scopedMemoryFlight, greetingFlight, pushFlight, feedbackFlight]); db.close() }
