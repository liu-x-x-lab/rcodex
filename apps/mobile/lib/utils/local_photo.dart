import 'dart:io';
import 'package:flutter/painting.dart';

FileImage localPhoto(String path) => FileImage(File(path));
bool localPhotoExists(String path) => File(path).existsSync();
