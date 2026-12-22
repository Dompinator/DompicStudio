cmake_minimum_required(VERSION 3.22)
project(KlangVstHost VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

include(FetchContent)

FetchContent_Declare(
  JUCE
  GIT_REPOSITORY https://github.com/juce-framework/JUCE.git
  GIT_TAG 8.0.4
  GIT_SHALLOW TRUE
)
FetchContent_MakeAvailable(JUCE)

juce_add_gui_app(KlangVstHost
  PRODUCT_NAME "DompicSTUDIO VST3 Host"
  COMPANY_NAME "DompicSTUDIO"
  BUNDLE_ID "com.dompicstudio.vsthost"
)

target_sources(KlangVstHost PRIVATE
  src/Main.cpp
  src/VstHostEngine.h
  src/VstHostEngine.cpp
)

target_compile_definitions(KlangVstHost PRIVATE
  JUCE_PLUGINHOST_VST3=1
  JUCE_WEB_BROWSER=0
  JUCE_USE_CURL=0
  JUCE_DISPLAY_SPLASH_SCREEN=0
  JUCE_STRICT_REFCOUNTEDPOINTER=1
  JUCE_APPLICATION_NAME_STRING="$<TARGET_PROPERTY:KlangVstHost,JUCE_PRODUCT_NAME>"
  JUCE_APPLICATION_VERSION_STRING="$<TARGET_PROPERTY:KlangVstHost,JUCE_VERSION>"
)

target_link_libraries(KlangVstHost PRIVATE
  juce::juce_audio_basics
  juce::juce_audio_devices
  juce::juce_audio_formats
  juce::juce_audio_processors
  juce::juce_audio_utils
  juce::juce_core
  juce::juce_data_structures
  juce::juce_events
  juce::juce_graphics
  juce::juce_gui_basics
  juce::juce_gui_extra
  PUBLIC
  juce::juce_recommended_config_flags
  juce::juce_recommended_warning_flags
)
