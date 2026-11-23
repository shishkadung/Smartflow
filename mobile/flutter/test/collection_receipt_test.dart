import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/data/office_document_types.dart';
import 'package:smartflow/utils/document_types.dart';
import 'package:smartflow/utils/suggest_forward_office.dart';

void main() {
  test('only Treasury registers a Collection Receipt', () {
    expect(documentTypesForOffice('TRE'), contains('Collection Receipt'));
    for (final office in ['ENG', 'HR', 'BUD', 'ACC', 'MAY']) {
      expect(
        documentTypesForOffice(office),
        isNot(contains('Collection Receipt')),
      );
    }
  });

  test('a named Others folder is not a Collection Receipt', () {
    expect(isCollectionReceiptDocumentType('Collection Receipt'), isTrue);
    expect(
      isCollectionReceiptDocumentType('Others: Collection receipt copies'),
      isFalse,
    );
  });

  test(
    'Treasury hands a Collection Receipt to Accounting, which ends the route',
    () {
      expect(
        suggestForwardOffice(
          documentType: 'Collection Receipt',
          fromOfficeCode: 'TRE',
        )?.officeCode,
        'ACC',
      );
      expect(
        suggestForwardOffice(
          documentType: 'Collection Receipt',
          fromOfficeCode: 'ACC',
          visitedOfficeCodes: const ['TRE'],
        ),
        isNull,
      );
    },
  );

  test('DV and Approved Budget routes are unchanged', () {
    expect(
      suggestForwardOffice(
        documentType: 'Disbursement Voucher',
        fromOfficeCode: 'TRE',
      )?.officeCode,
      'MAY',
    );
    expect(
      suggestForwardOffice(
        documentType: 'Approved Budget',
        fromOfficeCode: 'BUD',
      ),
      isNull,
    );
  });

  test(
    'the Treasury hint for a DV says sends, in plain words, not forwards',
    () {
      final hint = suggestForwardOffice(
        documentType: 'Disbursement Voucher',
        fromOfficeCode: 'TRE',
      );
      expect(
        hint?.reason,
        'Treasury sends the DV to the Office of the Mayor for signature.',
      );
      expect(hint?.reason, isNot(contains('forward')));
    },
  );

  test(
    'only Budget registers an Approved Budget; Accounting receives it and ends the route',
    () {
      expect(documentTypesForOffice('BUD'), contains('Approved Budget'));
      for (final office in ['ENG', 'HR', 'ACC', 'TRE', 'MAY']) {
        expect(
          documentTypesForOffice(office),
          isNot(contains('Approved Budget')),
        );
      }
      expect(
        suggestForwardOffice(
          documentType: 'Approved Budget',
          fromOfficeCode: 'ACC',
        ),
        isNull,
      );
      expect(
        suggestForwardOffice(
          documentType: 'Approved Budget',
          fromOfficeCode: 'ACC',
          visitedOfficeCodes: const ['BUD'],
        ),
        isNull,
      );
    },
  );
}
