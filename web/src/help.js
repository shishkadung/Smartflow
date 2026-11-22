/** In-app help — aligned with Flutter help_guides.dart */
import { isAccountingAdmin } from './accounting-workspace.js'

export const HELP_PAGES = {
  documents: {
    title: 'How to use Documents',
    purpose: 'Open a folder to see where it is now, when it is due, what to do next, and everywhere it has been.',
    steps: [
      'Incoming: folders sent to your office. Press Receive only when the paper folder is in your hands.',
      'At your office: folders you hold. Send one to the next office, or send it back with a reason if something is wrong.',
      'Administrators can look at any office and see which folders are late. The Accounting Head can use the switch at the top to see all offices or only the Accounting Office.',
      'Heads and administrators can only look. Office staff receive and send folders.',
      'Completed folders keep their QR and history. Filing is separate from payment release.',
    ],
  },
  home: {
    title: 'How to use Home',
    purpose:
      'Home shows today’s work for your office — what arrived, what you sent, and what is still on your desk.',
    steps: [
      'Press Receive on a folder that arrived, or Send on a folder on your desk.',
      'Use Scan when the label is in your hands.',
      'Press Register only when the paper folder is already at your office. To ask another office for a file, use Requests.',
      'History is the record of what happened. You do not receive or send from History.',
    ],
  },
  scan: {
    title: 'How to use Scan',
    purpose:
      'Scan the QR label or type the tracking ID to find a folder. Looking it up records nothing. A folder is recorded as received or sent only when office staff confirm it.',
    steps: [
      'Point the camera at the label, or type or paste the tracking ID.',
      'You will see the one thing you can do next: Receive or Send. Heads and administrators can only look.',
      'Already here? Do not receive it again — send it when it leaves.',
      'Label missing or damaged? Type the Document ID. It starts with DOC-.',
    ],
  },
  register: {
    title: 'How to use Register',
    purpose:
      'Register a folder only when the paper folder is already at your office. This gives it a tracking ID and QR label.',
    steps: [
      'Use Register only if the paper folder is on your desk now.',
      'Do not register a folder just to ask another office for it. Use Requests.',
      'To see or print the QR label, open the folder in Documents and choose QR label. Printing is optional.',
      'To pass it on, press Send this folder and choose the office. That office presses Receive when it arrives.',
    ],
  },
  requests: {
    title: 'How to use Requests',
    purpose:
      'A request is a written ask, such as “please prepare this” or “please send me this file”. It is not the same as scanning a folder.',
    steps: [
      'Inbox: requests sent to your office. Accept or Decline each one.',
      'My requests: requests you sent to other offices.',
      'Active means waiting or accepted. Past keeps finished, declined and cancelled requests.',
      'Accepting a request does not receive a folder. You can link a folder that already exists. Staff register only a folder that is at their office and has no label.',
      'Payment requests: Accounting accepts; Treasury marks the payment as released when it is done.',
    ],
  },
  officeChecklists: {
    title: 'How to use Office checklists',
    purpose:
      'Publish the attachment names your office requires for a document type. Staff apply one when registering a folder.',
    steps: [
      'Choose the document type, then list each attachment and mark which are required.',
      'Publish attachments as checklist. Staff then see it as Use … when they register that type.',
      'A checklist holds names only. Staff still count and enter the actual pages.',
      'Archive a checklist you no longer use. Folders already registered keep their contents.',
    ],
  },
  history: {
    title: 'How to use History',
    purpose: 'Review who registered, received or sent a folder, or see what your office received and sent on one day.',
    steps: [
      'Folder history: enter a tracking ID or open History from a folder.',
      'Read the folder history, one day at a time, for the full path between offices.',
      'Office activity: pick a day, then All, Received or Sent. Select a folder to open its history; use Previous and Next for a long day.',
      'Use this for follow-ups and COA support checks.',
    ],
  },
  alerts: {
    title: 'How to use Alerts',
    purpose:
      'Alerts tell you which folders are late or have not been received yet. Administrators see all offices; everyone else sees their own office.',
    steps: [
      'Open an alert to see which document needs attention.',
      'Overdue means the folder passed its due date. The alert tells you which time limit was used.',
      'Receipt not recorded means the folder was sent, but the receiving office has not pressed Receive yet. The folder may have arrived.',
      'Other offices’ delays appear on their Alerts (or Admin municipal view).',
    ],
  },
  profile: {
    title: 'How to use Profile',
    purpose: 'Your name card opens your profile. Account & security is where you change photo, edit details, and password.',
    steps: [
      'Tap your name card for name, office, and desk stats.',
      'Open Account & security to update your photo, name/username/email, change password, or log out.',
      'Use Show getting-started tips under Account & security for a short role guide.',
    ],
  },
  adminHome: {
    title: 'How to use Admin Home',
    purpose:
      'Overview of all offices. You watch the folders and prepare COA support. Clerks do the receiving and sending.',
    steps: [
      'Check active documents, overdue items, and pending sign-ups.',
      'Under By office, open an office card to see its folders.',
      'Open Custody reports from the main navigation for audit preparation. QR monitor, Users and Offices are also in the navigation. Offices opens Thresholds, where you set the time limits.',
      'Do not use this account to receive or send folders every day. The Accounting clerk account does that.',
    ],
  },
  adminUsers: {
    title: 'How to use Users',
    purpose: 'Approve or manage municipal accounts so each office has the right clerks and heads.',
    steps: [
      'Review pending sign-up requests first.',
      'Approve only people who belong to that office.',
      'Keep the admin account for oversight — clerks scan folders.',
    ],
  },
  adminReports: {
    title: 'How to use Custody reports',
    purpose:
      'Monthly custody summary to support COA preparation — not financial approval of vouchers.',
    steps: [
      'Pick the month/period and generate the summary.',
      'Export or review exceptions before submitting support docs.',
      'Remind clerks that History + Scan logs are the source of truth.',
    ],
  },
  adminThresholds: {
    title: 'How to use Thresholds',
    purpose: 'Choose when to flag a folder that stays at an office or has no recorded receipt after being sent.',
    steps: [
      'Choose the office and document type. Edit a current rule or add a new one.',
      'Offices start with 48 processing hours (72 for an Approved Budget) and 24 hours to record receipt. These are starting values: change any of them to fit how each office works.',
      'Processing hours start from the recorded receipt at the office. Receipt hours start from that office’s recorded send.',
      'Calendar hours run continuously, including nights, weekends and holidays. 48 hours = 2 days.',
      'A due date set on an individual folder takes priority over these limits.',
      'These are SmartFlow’s own alert limits, not a legal or official deadline. They only flag delays. They do not receive or send a folder, and they do not release payment.',
      'Open Offices to see every office’s limits side by side.',
    ],
  },
  adminOffices: {
    title: 'How to use Offices',
    purpose: 'Review municipal offices and their processing and receipt limits.',
    steps: [
      'Each office lists its current document-type rules.',
      'Use Manage thresholds, or Edit limits beside an office, to review or change those limits on the Thresholds page.',
      'When no custom rule exists, the starting limits apply: 48 processing hours and 24 hours to record receipt.',
    ],
  },
  adminSystem: {
    title: 'How to use System',
    purpose: 'Review API and database health and the latest verified system counts.',
    steps: [
      'Use Refresh status to check current health.',
      'After a failed refresh, retained information describes the last successful check.',
      'Retry an unavailable check before relying on its health or counts.',
    ],
  },
  headAnalytics: {
    title: 'How to use Analytics',
    purpose: 'Review the on-time rate and slow folders for your office.',
    steps: [
      'Choose the month to review its activity.',
      'Open a folder’s history to investigate a delay.',
      'Refresh or retry when current figures could not be verified.',
    ],
  },
  adminQrMonitor: {
    title: 'How to use QR scan monitor',
    purpose:
      'Audit accepted and rejected scans from the last 24 hours, 48 hours or 7 days (duplicates, wrong office, tampered QR) for COA support.',
    steps: [
      'Pick the time window, then filter Accepted / Rejected / All as needed.',
      'Needs review lists staff with 3 or more rejected scans in the window.',
      'Use rejected rows to show that state rules are enforced.',
      'Export CSV when the panel asks for an audit sample.',
    ],
  },
}

/** Resolve the current page guide. */
export function helpPageForPath(pathname) {
  const path = String(pathname || '').replace(/\/$/, '') || '/'
  switch (path) {
    case '/home':
    case '/head':
    case '/admin/accounting/queue':
      return 'home'
    case '/admin':
      return 'adminHome'
    case '/scan':
    case '/admin/accounting/lookup':
      return 'scan'
    case '/register':
      return 'register'
    case '/requests':
      return 'requests'
    case '/checklists':
      return 'officeChecklists'
    case '/documents':
      return 'documents'
    case '/history':
      return 'history'
    case '/alerts':
      return 'alerts'
    case '/profile':
      return 'profile'
    case '/admin/users':
      return 'adminUsers'
    case '/admin/offices':
      return 'adminOffices'
    case '/admin/thresholds':
      return 'adminThresholds'
    case '/admin/system':
      return 'adminSystem'
    case '/head/analytics':
    case '/admin/accounting/analytics':
      return 'headAnalytics'
    case '/admin/reports':
      return 'adminReports'
    case '/admin/qr-monitor':
      return 'adminQrMonitor'
    default:
      if (path.startsWith('/admin')) return 'adminHome'
      if (path.startsWith('/head') || path.startsWith('/home')) return 'home'
      return null
  }
}

export function roleTipFor(user) {
  const office = user.office_name || user.office_code || 'your office'
  if (isAccountingAdmin(user)) {
    return {
      title: 'Your account: Accounting Head / Admin',
      purpose: 'One sign-in covers your Accounting office work and your view of all offices. Office staff record receiving and sending.',
      bullets: [
        'Accounting office groups your queue, analytics, folder lookup, Requests and Office checklists.',
        'Documents has a switch at the top: All offices, or Accounting Office, which also shows Incoming. Folder lookup only finds and reviews a folder.',
        'You can also see every office. Use Dashboard, Documents, History, Alerts, QR monitor and Custody reports for that.',
        'Users, Offices and System remain available for administration. Offices also opens Thresholds, where you set time limits.',
      ],
    }
  }
  if (user.role === 'admin') {
    return {
      title: 'Your account: Municipal Accountant (Admin)',
      purpose:
        'You watch folders across all offices and review the custody reports. Office staff record receiving and sending.',
      bullets: [
        'Use Dashboard and Custody reports from the main navigation. QR monitor, Users and Offices are also directly available there. Offices opens Thresholds, where you set time limits.',
        'For Accounting folders, the Accounting clerk account does the receiving and sending.',
      ],
    }
  }
  if (user.role === 'head') {
    return {
      title: `Your account: Department Head · ${office}`,
      purpose:
        'You watch your office’s folders and delays. Office staff register folders and record receiving and sending.',
      bullets: [
        'Open a folder from the queue to see where it is and where it has been.',
        'Scan a QR label to find a folder. Looking it up records nothing.',
        'Use Requests to ask another office for a folder or inter-office work.',
        'History is the record of what happened. You do not receive or send from History.',
      ],
    }
  }
  return {
    title: `Your account: Clerk · ${office}`,
    purpose: `You move the folders at ${office}. Home shows what to receive and what to send.`,
    bullets: [
      'Home: Receive what arrived. Send what is already on your desk.',
      'Scan when the label is in your hands. One button is ready: Receive or Send.',
      'Asking another office for a file? Use Requests. Do not register that folder.',
      'History is the record of what happened. You do not receive or send from History.',
    ],
  }
}

function tipKey(username) {
  return `sf_role_tip_seen_v2_${String(username || '').trim().toLowerCase()}`
}

export function hasSeenRoleTip(username) {
  try {
    return localStorage.getItem(tipKey(username)) === '1'
  } catch {
    return true
  }
}

export function markRoleTipSeen(username) {
  try {
    localStorage.setItem(tipKey(username), '1')
  } catch {
    /* ignore */
  }
}

export function resetRoleTip(username) {
  try {
    localStorage.removeItem(tipKey(username))
  } catch {
    /* ignore */
  }
}
