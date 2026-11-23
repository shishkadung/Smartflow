import 'package:flutter_test/flutter_test.dart';
import 'package:smartflow/services/push_service.dart';

void main() {
  test('folder notices open Documents for each role', () {
    for (final type in ['folder_incoming', 'folder_reminder', null, 'other']) {
      expect(pushRouteFor(type, 'staff'), '/staff/documents');
      expect(pushRouteFor(type, 'head'), '/head/documents');
      expect(pushRouteFor(type, 'admin'), '/admin/documents');
    }
  });

  test('request notices open the Requests page of the role', () {
    for (final type in ['request_new', 'request_update']) {
      expect(pushRouteFor(type, 'staff'), '/staff/requests');
      expect(pushRouteFor(type, 'head'), '/head/requests');
      expect(pushRouteFor(type, 'admin'), '/admin/requests');
      expect(
        pushRouteFor(type, 'admin', accountingAdmin: true),
        '/admin/accounting/requests',
      );
    }
  });

  test('a sign-up notice opens Users for administrators', () {
    expect(pushRouteFor('signup_pending', 'admin'), '/admin/users');
    expect(pushRouteFor('signup_pending', 'staff'), '/staff/documents');
  });
}
