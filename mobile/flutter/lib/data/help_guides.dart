/// In-app help for clerks who are less familiar with phones/apps.
enum SfHelpPage {
  home,
  scan,
  register,
  requests,
  history,
  alerts,
  profile,
  adminHome,
  adminUsers,
  adminOffices,
  adminSystem,
  adminReports,
  adminThresholds,
  adminQrMonitor,
  officeChecklists,
}

class SfHelpGuide {
  const SfHelpGuide({
    required this.title,
    required this.purpose,
    required this.steps,
  });

  final String title;
  final String purpose;
  final List<String> steps;
}

class SfRoleTip {
  const SfRoleTip({
    required this.title,
    required this.purpose,
    required this.bullets,
  });

  final String title;
  final String purpose;
  final List<String> bullets;
}

SfHelpGuide sfHelpGuide(SfHelpPage page, {String role = 'staff'}) {
  if (role != 'staff' && (page == SfHelpPage.home || page == SfHelpPage.scan)) {
    return SfHelpGuide(
      title: page == SfHelpPage.scan
          ? 'How to use Scan'
          : 'How to use Dashboard',
      purpose:
          'See where folders are and what your office has done. Office staff register folders and record when they are received or sent.',
      steps: const [
        'Open a folder to see where it is now and where it has been.',
        'Use the QR label or the tracking ID to find a folder. Looking it up records nothing.',
        'Use Requests to ask another office for a folder or inter-office work.',
      ],
    );
  }
  switch (page) {
    case SfHelpPage.home:
      return const SfHelpGuide(
        title: 'How to use Dashboard',
        purpose:
            'Dashboard shows today’s work for your office — what arrived, what you sent, and what is still on your desk.',
        steps: [
          'Press Receive on a folder that arrived, or Send on a folder on your desk.',
          'Use Scan when the label is in your hands.',
          'Press Register only when the paper folder is already at your office. To ask another office for a file, use Requests.',
          'History is the record of what happened. You do not receive or send from History.',
        ],
      );
    case SfHelpPage.scan:
      return const SfHelpGuide(
        title: 'How to use Scan',
        purpose:
            'Scan the QR label or type the tracking ID to find a folder. Looking it up records nothing. A folder is recorded as received or sent only when office staff confirm it.',
        steps: [
          'Point the camera at the label, or type or paste the tracking ID.',
          'Check where the folder is first. Only a confirmed Receive or Send by office staff is recorded.',
          'Already here? Do not receive it again — send it when it leaves.',
          'Label missing or damaged? Type the Document ID. It starts with DOC-.',
        ],
      );
    case SfHelpPage.register:
      return const SfHelpGuide(
        title: 'How to use Register folder',
        purpose:
            'Register a folder only when the paper folder is already at your office. This gives it a tracking ID and QR label.',
        steps: [
          'Use Register folder only if the paper folder is on your desk now.',
          'Do not register a folder just to ask another office for it. Use Requests.',
          'To see or print the QR label, open the folder in Documents and choose QR label. Printing is optional.',
          'To pass it on, press Send this folder and choose the office. That office presses Receive when it arrives.',
        ],
      );
    case SfHelpPage.requests:
      return const SfHelpGuide(
        title: 'How to use Requests',
        purpose:
            'A request is a written ask, such as “please prepare this” or “please send me this file”. It is not the same as scanning a folder.',
        steps: [
          'Inbox: requests sent to your office. Accept or Decline each one.',
          'My requests: requests you sent to other offices. Active means waiting or accepted. Past keeps finished, declined and cancelled requests.',
          'Accepting a request does not receive a folder. You can link a folder that already exists. Staff register only a folder that is at their office and has no label.',
          'Payment requests: Accounting accepts; Treasury marks the payment as released when it is done.',
        ],
      );
    case SfHelpPage.history:
      return const SfHelpGuide(
        title: 'How to use History',
        purpose:
            'Choose Folder history for one folder, or Office activity for a dated office log.',
        steps: [
          'In Folder history, enter a tracking ID to see who registered, received and sent the folder.',
          'Read the full timeline from top to bottom. Office activity has date, Received/Sent filters and pages for the complete daily log.',
          'Use this for follow-ups and COA support checks.',
        ],
      );
    case SfHelpPage.alerts:
      return const SfHelpGuide(
        title: 'How to use Alerts',
        purpose:
            'Alerts tell you which folders are late or have not been received yet. Administrators see all offices; everyone else sees their own office.',
        steps: [
          'Open an alert to see which document needs attention.',
          'Overdue at office means the folder passed its deadline or the time limit for your office.',
          'Receipt not recorded means the folder was sent, but the receiving office has not pressed Receive yet. The folder may have arrived.',
          'Other offices’ delays appear on their Alerts (or Admin municipal view).',
        ],
      );
    case SfHelpPage.profile:
      return const SfHelpGuide(
        title: 'How to use Profile',
        purpose:
            'See profile is your identity card. Account & security is where you change photo, edit details, and password.',
        steps: [
          'Open See profile for name, office, and desk stats.',
          'Open Account & security to update your photo, name/username/email, change password, or log out.',
          'Tap Menu, the last button at the bottom of the screen, and then Help for how-to steps on the page you are on.',
        ],
      );
    case SfHelpPage.adminHome:
      return const SfHelpGuide(
        title: 'How to use Admin Home',
        purpose:
            'You can see all pilot offices and support COA preparation. Clerks do the receiving and sending.',
        steps: [
          'Check active documents, overdue items, and pending sign-ups.',
          'Open office tiles to see health per department.',
          'Use Custody reports and QR scan monitor for compliance views.',
          'Do not use this account to receive or send folders every day. The Accounting clerk account does that.',
        ],
      );
    case SfHelpPage.adminUsers:
      return const SfHelpGuide(
        title: 'How to use Users',
        purpose:
            'Approve or manage municipal accounts so each office has the right clerks and heads.',
        steps: [
          'Review pending sign-up requests first.',
          'Approve only people who belong to that office.',
          'Keep the admin account for oversight — clerks scan folders.',
        ],
      );
    case SfHelpPage.adminOffices:
      return const SfHelpGuide(
        title: 'How to use Offices',
        purpose:
            'View pilot offices included in SmartFlow (ENG, HR, BUD, ACC, TRE, MAY).',
        steps: [
          'Confirm each office code matches municipal structure.',
          'Clerks and heads are tied to these offices when they log in.',
        ],
      );
    case SfHelpPage.adminSystem:
      return const SfHelpGuide(
        title: 'How to use System status',
        purpose:
            'Quick health check that the API and database are reachable for the pilot.',
        steps: [
          'Green / OK means offices can scan and register.',
          'If a connection fails, retry and ask the administrator to check the service. A failure is not proof of zero activity.',
        ],
      );
    case SfHelpPage.adminReports:
      return const SfHelpGuide(
        title: 'How to use Custody reports',
        purpose:
            'Monthly custody summary to support COA preparation — not financial approval of vouchers.',
        steps: [
          'Pick the month/period and generate the summary.',
          'Export or review exceptions (gaps in the folder trail) before you send in supporting documents.',
          'Remind clerks that History + Scan logs are the source of truth.',
        ],
      );
    case SfHelpPage.adminThresholds:
      return const SfHelpGuide(
        title: 'How to use Alert time limits',
        purpose:
            'Set processing and receipt time limits so Alerts flag delays. Hours include nights and weekends; 48 hours means 2 calendar days.',
        steps: [
          'Select an office and tap a saved rule to prefill both limits. Use Add a rule for another document type.',
          'Offices start with 48 processing hours (72 for an Approved Budget) and 24 hours to record receipt. These are starting values: change any of them to fit how each office works.',
          'Processing starts after receipt; the receipt limit starts after sending. A folder’s own deadline takes priority.',
          'These are SmartFlow’s own alert limits, not a legal or official deadline. They only flag delays.',
          'Save changes so Alerts use the new rules.',
        ],
      );
    case SfHelpPage.adminQrMonitor:
      return const SfHelpGuide(
        title: 'How to use QR scan monitor',
        purpose:
            'Audit accepted and rejected scans from the last 24 hours, 48 hours or 7 days (duplicates, wrong office, tampered QR) for COA support.',
        steps: [
          'Pick the time window, then filter Accepted / Rejected / All as needed.',
          'Needs review lists staff with 3 or more rejected scans in the window.',
          'QR labels counts the folders still moving whose printed label has expired (print a new one) or expires within 30 days.',
          'Why scans were refused says what went wrong and what to do. A folder refused three or more times often has a damaged label or went to the wrong office: tap it to open its history.',
          'Use rejected rows to show that state rules are enforced.',
          'Export CSV when the panel asks for an audit sample.',
        ],
      );
    case SfHelpPage.officeChecklists:
      return const SfHelpGuide(
        title: 'How to use Office checklists',
        purpose:
            'Publish the attachment names your office requires for a document type. Staff apply one when registering a folder.',
        steps: [
          'Choose the document type, then list each attachment and mark which are required.',
          'Publish attachments as checklist. Staff then see it as Use … when they register that type.',
          'A checklist holds names only. Staff still count and enter the actual pages.',
          'Archive a checklist you no longer use. Folders already registered keep their contents.',
        ],
      );
  }
}

SfRoleTip sfRoleTip({
  required String role,
  required String officeCode,
  required String officeName,
}) {
  final office = officeName.isNotEmpty ? officeName : officeCode;
  switch (role) {
    case 'admin':
      return const SfRoleTip(
        title: 'Your account: Municipal Accountant (Admin)',
        purpose:
            'You see the status of all offices and the Custody reports. Clerks receive and send the folders. This account is not for that.',
        bullets: [
          'Use Home and Custody reports to see all offices. The QR monitor is in Menu, under Municipal monitoring.',
          'Users, Offices and System are in Menu, under Administration. The Alert time limits are inside Offices.',
          'For Accounting folders, the Accounting clerk account does the receiving and sending.',
        ],
      );
    case 'head':
      return SfRoleTip(
        title: 'Your account: Department Head · $office',
        purpose:
            'You watch your office’s folders and delays. Office staff register folders and record receiving and sending.',
        bullets: [
          'Open a folder from the queue to see where it is and where it has been.',
          'Scan a QR label to find a folder. Looking it up records nothing.',
          'Use Requests to ask another office for a folder or inter-office work.',
          'History is the record of what happened. You do not receive or send from History.',
        ],
      );
    default:
      return SfRoleTip(
        title: 'Your account: Clerk · $office',
        purpose:
            'You move the folders at $office. Home shows what to receive and what to send.',
        bullets: [
          'Home: Receive what arrived. Send what is already on your desk.',
          'Scan when the label is in your hands. One button is ready: Receive or Send.',
          'Asking another office for a file? Use Requests. Do not register that folder.',
          'History is the record of what happened. You do not receive or send from History.',
        ],
      );
  }
}

/// Resolve page help from the current GoRouter path (fixed header ?).
SfHelpPage? sfHelpPageForPath(String path) {
  switch (path) {
    case '/staff':
    case '/head':
      return SfHelpPage.home;
    case '/admin':
      return SfHelpPage.adminHome;
    case '/staff/scan':
    case '/head/scan':
    case '/admin/scan':
      return SfHelpPage.scan;
    case '/staff/register':
    case '/head/register':
    case '/admin/register':
      return SfHelpPage.register;
    case '/staff/requests':
    case '/head/requests':
    case '/admin/requests':
      return SfHelpPage.requests;
    case '/staff/history':
    case '/head/history':
    case '/admin/history':
      return SfHelpPage.history;
    case '/staff/alerts':
    case '/head/alerts':
      return SfHelpPage.alerts;
    case '/staff/profile':
    case '/head/profile':
    case '/admin/profile':
      return SfHelpPage.profile;
    case '/head/queue':
    case '/head/analytics':
      return SfHelpPage.home;
    case '/head/checklists':
    case '/admin/checklists':
      return SfHelpPage.officeChecklists;
    case '/admin/users':
      return SfHelpPage.adminUsers;
    case '/admin/offices':
      return SfHelpPage.adminOffices;
    case '/admin/system':
      return SfHelpPage.adminSystem;
    case '/admin/reports':
      return SfHelpPage.adminReports;
    case '/admin/thresholds':
      return SfHelpPage.adminThresholds;
    case '/admin/qr-monitor':
      return SfHelpPage.adminQrMonitor;
    default:
      if (path.startsWith('/admin')) return SfHelpPage.adminHome;
      if (path.startsWith('/head') || path.startsWith('/staff')) {
        return SfHelpPage.home;
      }
      return null;
  }
}

/// Map clerk overview screens to help pages.
SfHelpPage? sfHelpPageForClerkScreen(String screenName) {
  switch (screenName) {
    case 'home':
      return SfHelpPage.home;
    case 'scan':
      return SfHelpPage.scan;
    case 'register':
    case 'registerSuccess':
      return SfHelpPage.register;
    case 'history':
      return SfHelpPage.history;
    case 'alerts':
      return SfHelpPage.alerts;
    case 'profile':
      return SfHelpPage.profile;
    case 'requests':
      return SfHelpPage.requests;
    default:
      return null;
  }
}
