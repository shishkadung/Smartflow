import '../data/office_document_types.dart';

/// Folder type a handler registers for an accepted request.
String folderTypeForRequest(Map<String, dynamic> request) =>
    switch (request['document_category']) {
      'budget' => 'Approved Budget',
      'disbursement' => 'Disbursement Voucher',
      _ => kOtherDocumentType,
    };

/// Accepted requests this office can answer by registering the folder it already holds.
///
/// Presentation only. It repeats the conditions the linked Register flow enforces: accepted,
/// handled by this office, no folder linked yet and a folder type the office can register.
/// Sorted by required-by date, with undated requests last.
List<Map<String, dynamic>> requestsWaitingForFolder(
  Iterable<dynamic> requests,
  int officeId,
  List<String> officeTypes,
) {
  String due(Map<String, dynamic> request) {
    final raw = '${request['required_by'] ?? ''}';
    return raw.length >= 10 ? raw.substring(0, 10) : '9999-12-31';
  }

  final result = <Map<String, dynamic>>[];
  for (final item in requests) {
    if (item is! Map) continue;
    final request = Map<String, dynamic>.from(item);
    final handler = request['handler_office'];
    final handlerId = handler is Map
        ? (handler['office_id'] as num?)?.toInt()
        : null;
    final linked = request['related_document_id'];
    if (request['status'] == 'approved' &&
        (linked == null || '$linked'.isEmpty) &&
        handlerId == officeId &&
        officeTypes.contains(folderTypeForRequest(request))) {
      result.add(request);
    }
  }
  result.sort((a, b) {
    final byDue = due(a).compareTo(due(b));
    if (byDue != 0) return byDue;
    return ((a['id'] as num?)?.toInt() ?? 0).compareTo(
      (b['id'] as num?)?.toInt() ?? 0,
    );
  });
  return result;
}

/// Whether to offer "Register folder" right after a request is accepted: only staff of the handling
/// office, only while no folder is linked, and only for a folder type that office can register.
bool offerRegisterAfterAccept({
  required Map<String, dynamic> request,
  required String role,
  required int? officeId,
  required List<String> officeTypes,
}) {
  final handler = request['handler_office'] as Map<String, dynamic>? ?? {};
  return role == 'staff' &&
      handler['office_id'] == officeId &&
      '${request['related_document_id'] ?? ''}'.isEmpty &&
      officeTypes.contains(folderTypeForRequest(request));
}
