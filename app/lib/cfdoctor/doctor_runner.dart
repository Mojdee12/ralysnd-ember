/// Build 2175 (component 5): the Doctor's runner — a Dart port of
/// the donor's `DoctorRunner` (scanner/engines/cfdoctor/
/// DoctorRunner.kt): staged probes with a bounded fan-out,
/// collecting [DoctorEvidence] rows.
///
/// This is the portable-subset runner for the Dart stages the
/// Doctor runs (triage / account / panel / scanner / config /
/// methods). The donor's tiered method dispatch (D/T/S/F/H/X/Q/C/W/R
/// with data/attempt budgets, semaphore 6, early stop) requires the
/// Kotlin Wire/NativeProbe layer and is NOT ported (build 2176 log,
/// CFNET-WIRE) — there is no data budget enforced here, and the
/// header no longer claims one.
library;

import 'evidence.dart';

/// One probe: a named check that yields evidence rows.
typedef DoctorProbe = Future<List<DoctorEvidence>> Function();

/// Progress of a run: which step, how far (0..1 by milestones, not
/// elapsed time), and the rows so far.
class DoctorProgress {
  DoctorProgress({this.step = 'idle', this.fraction = 0, this.rows = const []});

  final String step;
  final double fraction;
  final List<DoctorEvidence> rows;

  DoctorProgress copyWith({String? step, double? fraction, List<DoctorEvidence>? rows}) =>
      DoctorProgress(
        step: step ?? this.step,
        fraction: fraction ?? this.fraction,
        rows: rows ?? this.rows,
      );
}

/// A staged run: probes execute in order; a probe that throws yields
/// a failure row, never a crash. [parallel] bounds how many probes
/// run at once inside one stage (the donor's semaphore is 6; Dart
/// runs stages sequentially and probes within a stage in small
/// batches).
class DoctorRunner {
  DoctorRunner({this.parallel = 3, this.onProgress});

  final int parallel;
  final void Function(DoctorProgress progress)? onProgress;

  final List<DoctorEvidence> _rows = [];

  List<DoctorEvidence> get rows => List.unmodifiable(_rows);

  Future<List<DoctorEvidence>> runStage(
    String step,
    double fraction,
    List<DoctorProbe> probes,
  ) async {
    final stageRows = <DoctorEvidence>[];
    for (var i = 0; i < probes.length; i += parallel) {
      final batch = probes.sublist(i, (i + parallel).clamp(0, probes.length));
      final results = await Future.wait(
        batch.map((p) async {
          try {
            return await p();
          } catch (e) {
            return [
              DoctorEvidence.failure(id: step, route: 'run', phase: 'run', error: e),
            ];
          }
        }),
      );
      for (final rs in results) {
        stageRows.addAll(rs);
      }
      _rows.addAll(stageRows);
      onProgress?.call(DoctorProgress(step: step, fraction: fraction, rows: List.of(_rows)));
    }
    return stageRows;
  }
}
