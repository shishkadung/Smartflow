/// Extract SmartFlow document ID from QR payload or manual entry.
String? parseTrackingId(String raw) {
  final trimmed = raw.trim();
  if (trimmed.isEmpty) return null;

  if (isSignedQrPayload(trimmed)) {
    return null;
  }

  final direct = RegExp(r'^DOC-\d{4}-\d{6}$', caseSensitive: false);
  if (direct.hasMatch(trimmed)) {
    return trimmed.toUpperCase();
  }

  final embedded = RegExp(r'DOC-\d{4}-\d{6}', caseSensitive: false);
  final match = embedded.firstMatch(trimmed);
  if (match != null) {
    return match.group(0)!.toUpperCase();
  }

  return null;
}

/// Secured label format: SF1.{payload}.{signature}
bool isSignedQrPayload(String raw) {
  final trimmed = raw.trim();
  if (!trimmed.startsWith('SF1.')) return false;
  final parts = trimmed.split('.');
  return parts.length == 3 &&
      parts[0] == 'SF1' &&
      parts[1].isNotEmpty &&
      parts[2].isNotEmpty;
}

/// Clerk UI: whether IN / OUT actions are allowed (mirrors server rules).
({bool canIn, bool canOut, String statusLine, String? blockReason})
clerkScanActions({
  required Map<String, dynamic>? lastMovement,
  required int myOfficeId,
  String? currentStatus,
  int? currentOfficeId,
  String? currentOfficeName,
  int? destinationOfficeId,
  String? destinationOfficeName,
  String role = 'staff',
}) {
  final lastStatus = currentStatus?.toUpperCase();
  final lastOfficeId = currentOfficeId;

  if (role != 'staff') {
    return (
      canIn: false,
      canOut: false,
      statusLine: lastStatus != null && lastOfficeId != null
          ? _plainStatusLine(
              lastStatus,
              currentOfficeName ?? 'office #$lastOfficeId',
            )
          : 'Nothing recorded yet',
      blockReason:
          'View only. Office staff register folders and record receiving and sending.',
    );
  }

  if (lastStatus == null || lastOfficeId == null) {
    return (
      canIn: true,
      canOut: false,
      statusLine: 'Nothing recorded yet. Receive the folder when it arrives.',
      blockReason: null,
    );
  }

  final office = currentOfficeName ?? 'office #$lastOfficeId';
  final statusLine = _plainStatusLine(lastStatus, office);

  if (lastStatus == 'IN' && lastOfficeId == myOfficeId) {
    return (
      canIn: false,
      canOut: true,
      statusLine: statusLine,
      blockReason: null,
    );
  }

  if (lastStatus == 'OUT' && lastOfficeId == myOfficeId) {
    return (
      canIn: false,
      canOut: false,
      statusLine: statusLine,
      blockReason:
          'You already sent this folder. The receiving office will press Receive when it arrives.',
    );
  }

  if (lastStatus == 'IN' && lastOfficeId != myOfficeId) {
    return (
      canIn: false,
      canOut: false,
      statusLine: statusLine,
      blockReason:
          'Still at $office. That office must send it first before you can receive it.',
    );
  }

  if (destinationOfficeId != null &&
      destinationOfficeId > 0 &&
      destinationOfficeId != myOfficeId) {
    final destination = destinationOfficeName?.trim();
    return (
      canIn: false,
      canOut: false,
      statusLine: statusLine,
      blockReason:
          'Sent to ${destination == null || destination.isEmpty ? 'office #$destinationOfficeId' : destination}. Only the recorded receiving office can confirm receipt. Ask the sending office to correct an incorrect destination before receipt.',
    );
  }

  // Effective destination matches this office, or an older OUT has no destination.
  return (
    canIn: true,
    canOut: false,
    statusLine: statusLine,
    blockReason: null,
  );
}

/// Where the folder is, in plain words: "At Budget Office" or "Sent from Budget Office" (never the IN / OUT codes).
String _plainStatusLine(String status, String office) =>
    status == 'OUT' ? 'Sent from $office' : 'At $office';
