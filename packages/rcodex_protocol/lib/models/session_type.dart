enum SessionType { development, assistant }

extension SessionTypeWireValue on SessionType {
  String get wireValue => switch (this) {
    SessionType.development => 'development',
    SessionType.assistant => 'assistant',
  };
}

SessionType normalizeSessionType(Object? value) {
  if (value is SessionType) {
    return value;
  }
  return switch (value?.toString().trim()) {
    'assistant' => SessionType.assistant,
    _ => SessionType.development,
  };
}
