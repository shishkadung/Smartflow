import 'package:flutter/material.dart';
import '../theme/smartflow_theme.dart';

/// The one figure an administrator or head looks for first: how many folders are overdue, large, with a line of context.
/// Matches the web dashboard hero. The whole card opens the overdue list when [onTap] is given.
class SfOverdueHero extends StatelessWidget {
  const SfOverdueHero({
    super.key,
    required this.caption,
    required this.value,
    required this.sub,
    this.onTap,
  });

  final String caption;
  final int value;
  final String sub;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final big = SfColors.countInk(value, live: SfColors.red);
    return Semantics(
      container: true,
      label: '$caption: $value. $sub',
      button: onTap != null,
      excludeSemantics: true,
      child: Material(
        color: SfColors.bg2,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(12),
          side: const BorderSide(color: SfColors.border),
        ),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 18, 20, 18),
            child: Row(
              children: [
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        caption,
                        style: const TextStyle(
                          fontSize: 14,
                          fontWeight: FontWeight.w600,
                          color: SfColors.muted,
                        ),
                      ),
                      Text(
                        '$value',
                        style: TextStyle(
                          fontSize: 56,
                          height: 1.1,
                          fontWeight: FontWeight.w800,
                          color: big,
                        ),
                      ),
                      Text(
                        sub,
                        style: const TextStyle(
                          fontSize: 15,
                          color: SfColors.muted,
                          height: 1.35,
                        ),
                      ),
                    ],
                  ),
                ),
                if (onTap != null)
                  const Icon(
                    Icons.chevron_right_rounded,
                    size: 22,
                    color: SfColors.muted,
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
