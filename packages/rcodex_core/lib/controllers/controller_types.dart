typedef CoreStateListener<T> = void Function(T state);

List<T> boundedList<T>(Iterable<T> values, int limit) {
  final safeLimit = limit.clamp(0, 10000);
  return List.unmodifiable(values.take(safeLimit));
}

String? normalizeCursor(String? cursor) {
  final value = cursor?.trim();
  return value == null || value.isEmpty ? null : value;
}
