# The following five lines of boilerplate have to be in your project's
# CMakeLists in this exact order for cmake to work correctly
cmake_minimum_required(VERSION 3.22)

# 펌웨어 버전: 키링 등록 때 서버에 fwVersion으로 올라간다 (IDENTITY)
set(PROJECT_VER "0.3.0")

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(moida_key)
