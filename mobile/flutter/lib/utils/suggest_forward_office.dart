import 'document_types.dart';

/// LGU routing hints for Mark OUT (physical folder handoff).
class ForwardSuggestion {
  const ForwardSuggestion({required this.officeCode, required this.reason});

  final String officeCode;
  final String reason;
}

/// Next office code to highlight, or null if no rule.
///
/// DV trail: ENG → BUD → ACC → TRE → MAY → TRE (check release).
ForwardSuggestion? suggestForwardOffice({
  required String documentType,
  required String fromOfficeCode,
  List<String> visitedOfficeCodes = const [],
}) {
  final from = fromOfficeCode.trim().toUpperCase();
  final visited = visitedOfficeCodes
      .map((c) => c.trim().toUpperCase())
      .toList();

  if (isCollectionReceiptDocumentType(documentType)) {
    if (from == 'ACC' && visited.contains('TRE')) {
      return null;
    }
    if (from == 'TRE') {
      return const ForwardSuggestion(
        officeCode: 'ACC',
        reason: 'Treasury hands collection receipts to Accounting for the journal.',
      );
    }
    return const ForwardSuggestion(
      officeCode: 'TRE',
      reason: 'Collection receipts start at Treasury.',
    );
  }

  if (isApprovedBudgetDocumentType(documentType)) {
    if (from == 'ACC' && visited.contains('BUD')) {
      return null;
    }
    if (from == 'BUD') {
      return const ForwardSuggestion(
        officeCode: 'ACC',
        reason: 'Approved budgets are forwarded to Accounting.',
      );
    }
    if (from == 'ENG') {
      return const ForwardSuggestion(
        officeCode: 'BUD',
        reason: 'Engineering often sends project files to Budget first.',
      );
    }
    return const ForwardSuggestion(
      officeCode: 'BUD',
      reason: 'Budget office usually handles budget documents.',
    );
  }

  if (isDisbursementDocumentType(documentType)) {
    if (from == 'ENG') {
      return const ForwardSuggestion(
        officeCode: 'BUD',
        reason: 'DV from Engineering often goes to Budget for fund check.',
      );
    }
    if (from == 'BUD') {
      return const ForwardSuggestion(
        officeCode: 'ACC',
        reason:
            'After Budget review, DVs go to Accounting for supporting-doc check.',
      );
    }
    if (from == 'ACC') {
      if (visited.contains('TRE') && visited.contains('MAY')) {
        return null;
      }
      return const ForwardSuggestion(
        officeCode: 'TRE',
        reason:
            'After Accounting, the folder goes to Treasury for payment processing.',
      );
    }
    if (from == 'TRE') {
      if (visited.contains('MAY')) {
        return const ForwardSuggestion(
          officeCode: 'ACC',
          reason:
              'After Mayor and check release, return the folder to Accounting if needed.',
        );
      }
      return const ForwardSuggestion(
        officeCode: 'MAY',
        reason:
            'Treasury forwards the DV to the Office of the Mayor for signature.',
      );
    }
    if (from == 'MAY') {
      return const ForwardSuggestion(
        officeCode: 'TRE',
        reason: 'After Mayor signature, return to Treasury for check release.',
      );
    }
    if (from == 'HR') {
      return const ForwardSuggestion(
        officeCode: 'ACC',
        reason: 'Disbursement vouchers are released through Accounting.',
      );
    }
    return const ForwardSuggestion(
      officeCode: 'ACC',
      reason:
          'Disbursement documents typically go to Accounting, then Treasury and Mayor.',
    );
  }

  return null;
}
