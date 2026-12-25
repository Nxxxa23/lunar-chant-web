package app.lunarchant.server.account;

import app.lunarchant.server.ServiceProperties;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.stereotype.Component;

@Component
final class CredentialCipher {

  private static final int NONCE_BYTES = 12;
  private static final int TAG_BITS = 128;
  private final SecretKey key;
  private final int keyVersion;
  private final SecureRandom random = new SecureRandom();

  CredentialCipher(ServiceProperties properties) {
    byte[] decoded;
    try {
      decoded = Base64.getDecoder().decode(properties.credentialKey());
    } catch (IllegalArgumentException failure) {
      throw new IllegalStateException("APP_CREDENTIAL_KEY must be a Base64-encoded 32-byte key.");
    }
    if (decoded.length != 32) {
      throw new IllegalStateException("APP_CREDENTIAL_KEY must be a Base64-encoded 32-byte key.");
    }
    this.key = new SecretKeySpec(decoded, "AES");
    this.keyVersion = properties.credentialKeyVersion();
  }

  int keyVersion() {
    return keyVersion;
  }

  byte[] encrypt(String credential, long siteUserId, long accountId) {
    byte[] nonce = new byte[NONCE_BYTES];
    random.nextBytes(nonce);
    try {
      byte[] encrypted =
          cipher(Cipher.ENCRYPT_MODE, nonce, siteUserId, accountId)
              .doFinal(credential.getBytes(StandardCharsets.UTF_8));
      return ByteBuffer.allocate(nonce.length + encrypted.length).put(nonce).put(encrypted).array();
    } catch (GeneralSecurityException failure) {
      throw new IllegalStateException("Could not protect the platform credential.", failure);
    }
  }

  String decrypt(byte[] stored, int version, long siteUserId, long accountId) {
    if (version != keyVersion || stored.length <= NONCE_BYTES + TAG_BITS / Byte.SIZE) {
      throw new IllegalStateException("Could not read the platform credential.");
    }
    ByteBuffer payload = ByteBuffer.wrap(stored);
    byte[] nonce = new byte[NONCE_BYTES];
    payload.get(nonce);
    try {
      byte[] plaintext =
          cipher(Cipher.DECRYPT_MODE, nonce, siteUserId, accountId)
              .doFinal(stored, NONCE_BYTES, payload.remaining());
      return new String(plaintext, StandardCharsets.UTF_8);
    } catch (GeneralSecurityException failure) {
      throw new IllegalStateException("Could not read the platform credential.", failure);
    }
  }

  private Cipher cipher(int mode, byte[] nonce, long siteUserId, long accountId)
      throws GeneralSecurityException {
    Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
    cipher.init(mode, key, new GCMParameterSpec(TAG_BITS, nonce));
    cipher.updateAAD(
        ByteBuffer.allocate(1 + 2 * Long.BYTES + Integer.BYTES)
            .put((byte) 1)
            .putLong(siteUserId)
            .putLong(accountId)
            .putInt(keyVersion)
            .array());
    return cipher;
  }
}
