#pragma once

#include <cstdint>
#include <filesystem>
#include <string>
#include <vector>

namespace wartung {

std::string sha256_bytes(const std::uint8_t* data, size_t size);
bool sha256_file(const std::filesystem::path& file_path, std::string& out_hex, std::string& out_error);
bool generate_permanent_password(size_t length, std::string& out_password, std::string& out_error);
std::string to_lower_ascii(std::string s);

}  // namespace wartung
