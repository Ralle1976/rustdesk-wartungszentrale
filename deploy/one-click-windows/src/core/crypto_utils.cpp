#include "core/crypto_utils.h"

#include <windows.h>
#include <bcrypt.h>

#include <array>
#include <cctype>
#include <fstream>
#include <vector>

namespace wartung {

std::string to_lower_ascii(std::string s) {
  for (char& ch : s) {
    ch = static_cast<char>(std::tolower(static_cast<unsigned char>(ch)));
  }
  return s;
}

std::string sha256_bytes(const std::uint8_t* data, size_t size) {
  BCRYPT_ALG_HANDLE alg = nullptr;
  BCRYPT_HASH_HANDLE hash = nullptr;
  if (BCryptOpenAlgorithmProvider(&alg, BCRYPT_SHA256_ALGORITHM, nullptr, 0) != 0) {
    return "";
  }

  DWORD hash_obj_size = 0;
  DWORD cb = 0;
  std::string hex;
  if (BCryptGetProperty(alg, BCRYPT_OBJECT_LENGTH, reinterpret_cast<PUCHAR>(&hash_obj_size),
                        sizeof(DWORD), &cb, 0) == 0) {
    std::vector<UCHAR> obj(hash_obj_size);
    if (BCryptCreateHash(alg, &hash, obj.data(), hash_obj_size, nullptr, 0, 0) == 0) {
      if (size == 0 || BCryptHashData(hash, const_cast<PUCHAR>(data), static_cast<ULONG>(size), 0) == 0) {
        std::array<UCHAR, 32> digest{};
        if (BCryptFinishHash(hash, digest.data(), static_cast<ULONG>(digest.size()), 0) == 0) {
          static constexpr char kHex[] = "0123456789abcdef";
          hex.reserve(64);
          for (UCHAR b : digest) {
            hex.push_back(kHex[(b >> 4) & 0x0F]);
            hex.push_back(kHex[b & 0x0F]);
          }
        }
      }
      BCryptDestroyHash(hash);
    }
  }
  BCryptCloseAlgorithmProvider(alg, 0);
  return hex;
}

bool sha256_file(const std::filesystem::path& file_path, std::string& out_hex, std::string& out_error) {
  std::ifstream in(file_path, std::ios::binary);
  if (!in) {
    out_error = "Datei konnte zum Pruefsummen-Test nicht geoeffnet werden.";
    return false;
  }

  BCRYPT_ALG_HANDLE alg = nullptr;
  BCRYPT_HASH_HANDLE hash = nullptr;
  if (BCryptOpenAlgorithmProvider(&alg, BCRYPT_SHA256_ALGORITHM, nullptr, 0) != 0) {
    out_error = "BCryptOpenAlgorithmProvider(SHA256) fehlgeschlagen.";
    return false;
  }

  DWORD hash_obj_size = 0;
  DWORD cb = 0;
  bool ok = false;
  if (BCryptGetProperty(alg, BCRYPT_OBJECT_LENGTH, reinterpret_cast<PUCHAR>(&hash_obj_size),
                        sizeof(DWORD), &cb, 0) == 0) {
    std::vector<UCHAR> obj(hash_obj_size);
    if (BCryptCreateHash(alg, &hash, obj.data(), hash_obj_size, nullptr, 0, 0) == 0) {
      std::vector<char> buf(65536);
      bool hash_ok = true;
      while (in) {
        in.read(buf.data(), static_cast<std::streamsize>(buf.size()));
        const std::streamsize got = in.gcount();
        if (got > 0) {
          if (BCryptHashData(hash, reinterpret_cast<PUCHAR>(buf.data()),
                             static_cast<ULONG>(got), 0) != 0) {
            hash_ok = false;
            break;
          }
        }
      }
      std::array<UCHAR, 32> digest{};
      if (hash_ok && BCryptFinishHash(hash, digest.data(), static_cast<ULONG>(digest.size()), 0) == 0) {
        static constexpr char kHex[] = "0123456789abcdef";
        out_hex.clear();
        out_hex.reserve(64);
        for (UCHAR b : digest) {
          out_hex.push_back(kHex[(b >> 4) & 0x0F]);
          out_hex.push_back(kHex[b & 0x0F]);
        }
        ok = true;
      }
      BCryptDestroyHash(hash);
    }
  }
  BCryptCloseAlgorithmProvider(alg, 0);
  if (!ok) {
    out_error = "SHA-256 Berechnung fehlgeschlagen.";
  }
  return ok;
}

bool generate_permanent_password(size_t length, std::string& out_password, std::string& out_error) {
  // Unambiguous alphabet matching deploy/customer-package/password.ps1
  static constexpr char kAlphabet[] =
      "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%+-=";
  constexpr size_t kAlphaLen = sizeof(kAlphabet) - 1;
  constexpr unsigned int kLimit = (256u / kAlphaLen) * kAlphaLen;

  if (length < 16 || length > 64) {
    out_error = "Passwortlaenge muss zwischen 16 und 64 Zeichen liegen.";
    return false;
  }

  out_password.clear();
  out_password.reserve(length);
  std::array<UCHAR, 64> rand_buf{};
  while (out_password.size() < length) {
    if (BCryptGenRandom(nullptr, rand_buf.data(), static_cast<ULONG>(rand_buf.size()),
                        BCRYPT_USE_SYSTEM_PREFERRED_RNG) != 0) {
      out_error = "BCryptGenRandom fehlgeschlagen.";
      out_password.clear();
      return false;
    }
    for (UCHAR b : rand_buf) {
      if (b < kLimit) {
        out_password.push_back(kAlphabet[b % kAlphaLen]);
        if (out_password.size() == length) break;
      }
    }
  }
  return true;
}

}  // namespace wartung
