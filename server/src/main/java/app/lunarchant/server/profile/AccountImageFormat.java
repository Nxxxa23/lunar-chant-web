package app.lunarchant.server.profile;

import app.lunarchant.server.internal.ApiFailure;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.ByteBuffer;
import java.util.Locale;
import java.util.Set;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;

final class AccountImageFormat {

  private static final Set<String> IMAGE_IO_FORMATS = Set.of("jpeg", "png", "gif", "webp");

  private AccountImageFormat() {}

  static String detect(byte[] bytes) {
    if (bytes.length >= 32 && tag(ByteBuffer.wrap(bytes), 4, "ftyp")) {
      if (isAvif(ByteBuffer.wrap(bytes))) return "image/avif";
      throw ApiFailure.invalidRequest();
    }
    try (var stream = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
      var readers = ImageIO.getImageReaders(stream);
      if (!readers.hasNext()) throw ApiFailure.invalidRequest();
      var reader = readers.next();
      try {
        String format = reader.getFormatName().toLowerCase(Locale.ROOT);
        if (!IMAGE_IO_FORMATS.contains(format)) throw ApiFailure.invalidRequest();
        reader.setInput(stream);
        int width = reader.getWidth(0);
        int height = reader.getHeight(0);
        if (width <= 0 || height <= 0 || (long) width * height > 40_000_000L) {
          throw ApiFailure.invalidRequest();
        }
        if (reader.read(0) == null) throw ApiFailure.invalidRequest();
        return "image/" + format;
      } finally {
        reader.dispose();
      }
    } catch (IOException | IllegalArgumentException | IndexOutOfBoundsException failure) {
      throw ApiFailure.invalidRequest();
    }
  }

  // AVIF uses ISO BMFF boxes. Require the AVIF brand and a primary image with
  // declared item locations, properties and media data, in bounded boxes.
  private static boolean isAvif(ByteBuffer file) {
    int end = boxEnd(file, 0, file.limit());
    if (end < 16 || end % 4 != 0) return false;
    boolean branded = tag(file, 8, "avif") || tag(file, 8, "avis");
    for (int name = 16; name + 4 <= end; name += 4) {
      branded |= tag(file, name, "avif") || tag(file, name, "avis");
    }
    if (!branded) return false;
    boolean metadata = false;
    boolean data = false;
    for (int box = end; box < file.limit(); box = end) {
      end = boxEnd(file, box, file.limit());
      if (end < 0) return false;
      int payload = box + (file.getInt(box) == 1 ? 16 : 8);
      if (tag(file, box + 4, "meta")) {
        int properties = avifMetadata(file, payload + 4, end);
        if (properties < 0) return false;
        metadata |= (properties & 15) == 15;
        data |= (properties & 16) != 0;
      }
      data |= tag(file, box + 4, "mdat") && end > payload;
    }
    return metadata && data;
  }

  private static int avifMetadata(ByteBuffer file, int start, int end) {
    if (start > end) return -1;
    int found = 0;
    for (int box = start; box < end; ) {
      int next = boxEnd(file, box, end);
      if (next < 0) return -1;
      int size = next - box;
      int name = box + 4;
      if (tag(file, name, "pitm") && size >= 14) found |= 1;
      if (tag(file, name, "iloc") && size >= 16) found |= 2;
      if (tag(file, name, "iinf") && size >= 20) found |= 4;
      if (tag(file, name, "iprp") && hasAv1Properties(file, box, next)) found |= 8;
      if (tag(file, name, "idat") && size > 8) found |= 16;
      box = next;
    }
    return found;
  }

  private static boolean hasAv1Properties(ByteBuffer file, int start, int end) {
    int container = childBox(file, start, end, "ipco");
    if (container < 0) return false;
    int containerEnd = boxEnd(file, container, end);
    int av1 = childBox(file, container, containerEnd, "av1C");
    int extent = childBox(file, container, containerEnd, "ispe");
    if (av1 < 0 || extent < 0) return false;
    int config = payload(file, av1);
    int dimensions = payload(file, extent) + 4;
    return boxEnd(file, av1, containerEnd) - config >= 4
        && (file.get(config) & 0xff) == 0x81
        && boxEnd(file, extent, containerEnd) - dimensions >= 8
        && file.getInt(dimensions) > 0
        && file.getInt(dimensions + 4) > 0;
  }

  private static int childBox(ByteBuffer file, int start, int end, String name) {
    for (int box = payload(file, start); box < end; ) {
      int next = boxEnd(file, box, end);
      if (next < 0) return -1;
      if (tag(file, box + 4, name)) return box;
      box = next;
    }
    return -1;
  }

  private static int payload(ByteBuffer file, int box) {
    return box + (file.getInt(box) == 1 ? 16 : 8);
  }

  private static int boxEnd(ByteBuffer file, int start, int end) {
    int remaining = end - start;
    if (remaining < 8) return -1;
    long size = Integer.toUnsignedLong(file.getInt(start));
    if (size == 0) return end;
    if (size == 1) {
      if (remaining < 16) return -1;
      size = file.getLong(start + 8);
      if (size < 16) return -1;
    }
    return size >= 8 && size <= remaining ? start + (int) size : -1;
  }

  private static boolean tag(ByteBuffer bytes, int start, String name) {
    for (int index = 0; index < 4; index++) {
      if (bytes.get(start + index) != name.charAt(index)) return false;
    }
    return true;
  }
}
