#!/usr/bin/env ruby
# Generates the checked-in iFakerX.xcodeproj. Run it after adding, moving or removing a Swift source, or changing release/config.json:
#   ruby scripts/generate-xcodeproj.rb
# The output is deterministic, and an existing Package.resolved is kept.
require 'fileutils'
require 'json'

ROOT = File.expand_path('..', __dir__)

# Fastlane depends on xcodeproj, so its gem home works even when this Ruby lacks the gem.
def load_xcodeproj
  require 'xcodeproj'
rescue LoadError
  home = ENV.fetch('PATH', '').split(File::PATH_SEPARATOR).filter_map do |directory|
    executable = File.join(directory, 'fastlane')
    next unless File.file?(executable)
    bin = File.dirname(File.realpath(executable))
    # Homebrew keeps the gems under ../libexec; a RubyGems install keeps them next to bin/.
    [File.expand_path('../libexec', bin), File.expand_path('..', bin)].find { |path| Dir.exist?(File.join(path, 'specifications')) }
  end.first
  abort 'The xcodeproj gem is required: install it or fastlane' unless home
  Gem.paths = { 'GEM_PATH' => [home, *Gem.path].join(File::PATH_SEPARATOR) }
  require 'xcodeproj'
end
load_xcodeproj

CONFIG = JSON.parse(File.read(File.join(ROOT, 'release/config.json')))
VERSION = File.read(File.join(ROOT, 'VERSION')).strip
abort 'VERSION and release/config.json differ' unless CONFIG.fetch('version') == VERSION

APP = CONFIG.fetch('appName')
EXTENSION = "#{APP} Extension".freeze
UI_TESTS = "#{APP}UITests".freeze
BUNDLE_ID = CONFIG.fetch('bundleId')
MINIMUM_OS = CONFIG.fetch('minimumOS')
QUANTUMLEAP = { url: 'https://github.com/qtmleap/QuantumLeap.git', version: '1.6.0', products: %w[QuantumLeapAppInfo QuantumLeapUI] }.freeze
PROJECT_PATH = File.join(ROOT, "#{APP}.xcodeproj")
EXTENSION_HME_SOURCES = %w[HmeStore.swift HmeSiteRules.swift HmeBridge.swift].freeze
FLAVOR_CONDITIONS = { 'Debug' => 'DEBUG IFAKERX_HME_PUBLIC', 'Release' => 'IFAKERX_HME_PUBLIC' }.freeze
IPAD_ORIENTATIONS = %w[Portrait PortraitUpsideDown LandscapeLeft LandscapeRight].map { |name| "UIInterfaceOrientation#{name}" }.join(' ').freeze

# Both script phases start with this: the flavor selects the bundled resources and the conditions select the compiled code, so they must agree.
FLAVOR_CHECK_SCRIPT = <<~'SHELL'.freeze
  set -euo pipefail
  flavor="${IFAKERX_ARTIFACT_FLAVOR:-public-hme}"
  debug=0 public=0 experiment=0 hme=0
  for condition in ${IFAKERX_FLAVOR_CONDITIONS:-}; do
      case "$condition" in
          DEBUG) debug=1 ;;
          IFAKERX_HME_PUBLIC) public=1 hme=1 ;;
          IFAKERX_HME_EXPERIMENT) experiment=1 hme=1 ;;
          IFAKERX_HME_*) hme=1 ;;
      esac
  done
  case "$flavor" in
      standard) valid=$((!hme)) ;;
      public-hme) valid=$((public && !experiment)) ;;
      debug-hme) valid=$((experiment && debug && !public)) ;;
      *) valid=0 ;;
  esac
  if [ "$valid" != 1 ]; then
      echo "error: IFAKERX_ARTIFACT_FLAVOR=$flavor does not match IFAKERX_FLAVOR_CONDITIONS='${IFAKERX_FLAVOR_CONDITIONS:-}'" >&2
      exit 1
  fi
SHELL

LOCALIZATION_SCRIPT = (FLAVOR_CHECK_SCRIPT + <<~'SHELL').freeze
  resources="$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
  for language in en ja; do
      table="$resources/$language.lproj/ExperimentalHme.strings"
      if [ "${IFAKERX_ARTIFACT_FLAVOR:-public-hme}" = standard ]; then
          rm -f "$table"
      else
          mkdir -p "$resources/$language.lproj"
          plutil -convert binary1 -o "$table" "$SRCROOT/experimental/hme/locales/$language.lproj/ExperimentalHme.strings"
      fi
  done
SHELL

EXTENSION_RESOURCES_SCRIPT = (FLAVOR_CHECK_SCRIPT + <<~'SHELL').freeze
  export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.bun/bin:$PATH"
  staged="${IFAKERX_EXTENSION_RESOURCES_DIR:-}"
  if [ -z "$staged" ]; then
      staged="$DERIVED_FILE_DIR/staged-extension"
      rm -rf "$staged"
      node "$SRCROOT/scripts/stage-extension-resources.mjs" \
          --root "$SRCROOT" \
          --flavor "${IFAKERX_ARTIFACT_FLAVOR:-public-hme}" \
          --output "$staged"
  fi
  node "$SRCROOT/scripts/stage-extension-resources.mjs" \
      --install-from "$staged" \
      --dest "$TARGET_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
SHELL

# Identifiers follow each object's place and name in the project, so an unrelated change never renumbers the others.
class StableIdentifiers < Xcodeproj::Project::UUIDGenerator
  private

  def path_component_for_object(object)
    "#{object.isa}:#{object.display_name}"
  end

  def uuid_for_path(path)
    super[0, 24]
  end

  def verify_no_duplicates!(all_objects, all_new_objects)
    duplicates = all_objects - all_new_objects
    abort "Ambiguous project objects: #{duplicates.map { |object| @paths_by_object[object] }.join(', ')}" unless duplicates.empty?
  end
end

def configure(owner)
  owner.build_configurations.each { |build| build.build_settings = yield(build.name).sort.to_h }
end

def add_configurations(project, target)
  list = project.new(Xcodeproj::Project::Object::XCConfigurationList)
  %w[Debug Release].each do |name|
    build = project.new(Xcodeproj::Project::Object::XCBuildConfiguration)
    build.name = name
    list.build_configurations << build
  end
  list.default_configuration_is_visible = '0'
  list.default_configuration_name = 'Release'
  target.build_configuration_list = list
end

# Built by hand, because Project#new_target also adds a Foundation reference bound to one SDK version.
def add_target(project, name, type, settings)
  target = project.new(Xcodeproj::Project::Object::PBXNativeTarget)
  project.targets << target
  target.name = name
  target.product_name = name
  target.product_type = Xcodeproj::Constants::PRODUCT_TYPE_UTI.fetch(type)
  target.product_reference = project.products_group.new_product_ref_for_target(name, type)
  add_configurations(project, target)
  configure(target) { settings }
  [Xcodeproj::Project::Object::PBXSourcesBuildPhase, Xcodeproj::Project::Object::PBXFrameworksBuildPhase,
   Xcodeproj::Project::Object::PBXResourcesBuildPhase].each { |phase| target.build_phases << project.new(phase) }
  target
end

def add_script(target, name, script)
  phase = target.new_shell_script_build_phase(name)
  phase.shell_path = '/bin/bash'
  phase.shell_script = script
  phase.show_env_vars_in_log = '0'
  # What it writes depends on the flavor and on many inputs, so it runs in every build.
  phase.always_out_of_date = '1'
end

def swift_files(group)
  names = Dir.children(group.real_path).select { |name| name.end_with?('.swift') }.sort
  abort "No Swift sources in #{group.real_path}" if names.empty?
  names.map { |name| group.new_file(name) }
end

def project_settings(name)
  defaults = Xcodeproj::Constants::PROJECT_DEFAULT_BUILD_SETTINGS
  settings = defaults.fetch(:all).merge(defaults.fetch(name.downcase.to_sym))
  # DEBUG comes with the flavor conditions instead. Set here, it would survive a release flavor override.
  settings.delete('SWIFT_ACTIVE_COMPILATION_CONDITIONS')
  settings.merge(
    'CURRENT_PROJECT_VERSION' => CONFIG.fetch('build'),
    'IFAKERX_APP_GROUP_ID' => "group.#{BUNDLE_ID}",
    'IFAKERX_APP_PROFILE_SPECIFIER' => '',
    'IFAKERX_ARTIFACT_FLAVOR' => 'public-hme',
    'IFAKERX_CODE_SIGN_IDENTITY' => 'Apple Development',
    'IFAKERX_CODE_SIGN_STYLE' => 'Automatic',
    'IFAKERX_DEVELOPMENT_TEAM' => CONFIG.fetch('teamId'),
    'IFAKERX_EXTENSION_BUNDLE_ID' => "#{BUNDLE_ID}.Extension",
    'IFAKERX_EXTENSION_PROFILE_SPECIFIER' => '',
    'IFAKERX_FLAVOR_CONDITIONS' => FLAVOR_CONDITIONS.fetch(name),
    'IPHONEOS_DEPLOYMENT_TARGET' => MINIMUM_OS,
    'MARKETING_VERSION' => VERSION,
    'SDKROOT' => 'iphoneos',
    'SWIFT_COMPILATION_MODE' => name == 'Debug' ? 'singlefile' : 'wholemodule',
    'SWIFT_OPTIMIZATION_LEVEL' => name == 'Debug' ? '-Onone' : '-O',
    'SWIFT_VERSION' => '5.0',
    'TARGETED_DEVICE_FAMILY' => '1,2'
  )
end

COMMON_SETTINGS = {
  'PRODUCT_NAME' => '$(TARGET_NAME)',
  'SWIFT_ACTIVE_COMPILATION_CONDITIONS' => '$(inherited) $(IFAKERX_FLAVOR_CONDITIONS)'
}.freeze

# Only the app and the extension are signed. A release overrides the IFAKERX_* names, because a standard signing setting
# on the command line would also reach the resource bundles of the Swift packages, which cannot be signed that way.
SIGNING_SETTINGS = {
  'CODE_SIGN_IDENTITY' => '$(IFAKERX_CODE_SIGN_IDENTITY)',
  'CODE_SIGN_STYLE' => '$(IFAKERX_CODE_SIGN_STYLE)',
  'DEVELOPMENT_TEAM' => '$(IFAKERX_DEVELOPMENT_TEAM)'
}.freeze

APP_SETTINGS = COMMON_SETTINGS.merge(SIGNING_SETTINGS).merge(
  'ASSETCATALOG_COMPILER_APPICON_NAME' => 'AppIcon',
  'CODE_SIGN_ENTITLEMENTS' => 'release/host/App.entitlements',
  'ENABLE_USER_SCRIPT_SANDBOXING' => 'NO',
  'GENERATE_INFOPLIST_FILE' => 'NO',
  'INFOPLIST_FILE' => "#{APP}/App/Info.plist",
  'INFOPLIST_KEY_CFBundleDisplayName' => CONFIG.fetch('displayName'),
  'INFOPLIST_KEY_ITSAppUsesNonExemptEncryption' => CONFIG.fetch('usesNonExemptEncryption') ? 'YES' : 'NO',
  'INFOPLIST_KEY_UISupportedInterfaceOrientations_iPad' => IPAD_ORIENTATIONS,
  'INFOPLIST_KEY_UISupportedInterfaceOrientations_iPhone' => 'UIInterfaceOrientationPortrait',
  'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks'],
  'PRODUCT_BUNDLE_IDENTIFIER' => BUNDLE_ID,
  'PROVISIONING_PROFILE_SPECIFIER' => '$(IFAKERX_APP_PROFILE_SPECIFIER)'
).freeze

EXTENSION_SETTINGS = COMMON_SETTINGS.merge(SIGNING_SETTINGS).merge(
  'APPLICATION_EXTENSION_API_ONLY' => 'YES',
  'CODE_SIGN_ENTITLEMENTS' => 'release/host/Extension.entitlements',
  'ENABLE_USER_SCRIPT_SANDBOXING' => 'NO',
  'GENERATE_INFOPLIST_FILE' => 'NO',
  'INFOPLIST_FILE' => "#{APP}/Extension/Info.plist",
  'INFOPLIST_KEY_CFBundleDisplayName' => "#{CONFIG.fetch('displayName')} Extension",
  'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks'],
  'PRODUCT_BUNDLE_IDENTIFIER' => "#{BUNDLE_ID}.Extension",
  'PROVISIONING_PROFILE_SPECIFIER' => '$(IFAKERX_EXTENSION_PROFILE_SPECIFIER)',
  'SKIP_INSTALL' => 'YES'
).freeze

# The tests compare the version shown in the app with the version of their own bundle. They only run in a simulator, signed ad hoc.
UI_TEST_SETTINGS = COMMON_SETTINGS.merge(
  'CODE_SIGN_IDENTITY' => '-',
  'CODE_SIGN_INJECT_BASE_ENTITLEMENTS' => 'NO',
  'CODE_SIGN_STYLE' => 'Manual',
  'CURRENT_PROJECT_VERSION' => CONFIG.fetch('build'),
  'DEVELOPMENT_TEAM' => '',
  'GENERATE_INFOPLIST_FILE' => 'YES',
  'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks', '@loader_path/Frameworks'],
  'MARKETING_VERSION' => VERSION,
  'PRODUCT_BUNDLE_IDENTIFIER' => "#{BUNDLE_ID}.FlowUITests",
  'TEST_TARGET_NAME' => APP
).freeze

def add_sources(project, app, extension, ui_tests)
  scaffolding = project.main_group.new_group(APP, APP)
  app_group = scaffolding.new_group('App', 'App')
  app.add_file_references(swift_files(app_group))
  app_group.new_file('Info.plist')
  app.resources_build_phase.add_file_reference(app_group.new_file('Assets.xcassets'))
  scaffolding.new_group('Extension', 'Extension').new_file('Info.plist')

  host = project.main_group.new_group('Host', 'release/host')
  policy = swift_files(host.new_group('Policy', 'Policy'))
  settings = swift_files(host.new_group('Settings', 'Settings'))
  views = swift_files(host.new_group('App', 'App'))
  app.add_file_references([*policy, *settings, *views, host.new_file('SceneDelegate.swift')])
  extension.add_file_references([*policy, host.new_file('SafariWebExtensionHandler.swift')])
  %w[App.entitlements Extension.entitlements].each { |name| host.new_file(name) }
  strings = host.new_variant_group('Localizable.strings')
  %w[en ja].each { |language| strings.new_file("#{language}.lproj/Localizable.strings").name = language }
  app.resources_build_phase.add_file_reference(strings)

  hme = swift_files(project.main_group.new_group('HME', 'experimental/hme/native'))
  app.add_file_references(hme)
  extension.add_file_references(hme.select { |file| EXTENSION_HME_SOURCES.include?(file.path) })

  privacy = project.main_group.new_group('Release', 'release').new_file('PrivacyInfo.xcprivacy')
  privacy.last_known_file_type = 'text.xml'
  [app, extension].each { |target| target.resources_build_phase.add_file_reference(privacy) }

  ui_tests.add_file_references(swift_files(project.main_group.new_group('UITests', 'scripts/native-host-ui')))
end

def add_package(project, target)
  package = project.new(Xcodeproj::Project::Object::XCRemoteSwiftPackageReference)
  package.repositoryURL = QUANTUMLEAP[:url]
  package.requirement = { 'kind' => 'exactVersion', 'version' => QUANTUMLEAP[:version] }
  project.root_object.package_references << package
  QUANTUMLEAP[:products].each do |name|
    product = project.new(Xcodeproj::Project::Object::XCSwiftPackageProductDependency)
    product.package = package
    product.product_name = name
    target.package_product_dependencies << product
    build_file = project.new(Xcodeproj::Project::Object::PBXBuildFile)
    build_file.product_ref = product
    target.frameworks_build_phase.files << build_file
  end
end

def save_schemes(app, ui_tests)
  # Stale schemes of renamed targets must not stay shared.
  FileUtils.rm_rf(Xcodeproj::XCScheme.shared_data_dir(PROJECT_PATH))
  scheme = Xcodeproj::XCScheme.new
  scheme.add_build_target(app)
  scheme.set_launch_target(app)
  scheme.save_as(PROJECT_PATH, APP, true)

  tests = Xcodeproj::XCScheme.new
  tests.add_build_target(app)
  tests.add_build_target(ui_tests, false)
  tests.add_test_target(ui_tests)
  tests.set_launch_target(app)
  tests.save_as(PROJECT_PATH, UI_TESTS, true)
end

# objectVersion 56 is read alike by Xcode 26, Xcode 27 and the xcodeproj gem.
project = Xcodeproj::Project.new(PROJECT_PATH, false, 56)
project.root_object.preferred_project_object_version = '56'
project.root_object.development_region = 'en'
project.root_object.known_regions = %w[en ja Base]
configure(project) { |name| project_settings(name) }

app = add_target(project, APP, :application, APP_SETTINGS)
extension = add_target(project, EXTENSION, :app_extension, EXTENSION_SETTINGS)
ui_tests = add_target(project, UI_TESTS, :ui_test_bundle, UI_TEST_SETTINGS)
add_sources(project, app, extension, ui_tests)
add_package(project, app)

add_script(app, 'Copy Flavor Localizations', LOCALIZATION_SCRIPT)
add_script(extension, 'Stage & Copy Extension Resources', EXTENSION_RESOURCES_SCRIPT)
app.add_dependency(extension)
embed = app.new_copy_files_build_phase('Embed Foundation Extensions')
embed.symbol_dst_subfolder_spec = :plug_ins
embed.add_file_reference(extension.product_reference, true).settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
ui_tests.add_dependency(app)
project.root_object.attributes = {
  'BuildIndependentTargetsInParallel' => '1',
  'LastSwiftUpdateCheck' => '2620',
  'LastUpgradeCheck' => '2620',
  'TargetAttributes' => { ui_tests.uuid => { 'TestTargetID' => app.uuid } }
}

StableIdentifiers.new([project]).generate!
project.save
# Xcode writes this file when it first opens the project, which would leave the working tree dirty.
Xcodeproj::Workspace.new(nil, Xcodeproj::Workspace::FileReference.new('', 'self')).save_as(File.join(PROJECT_PATH, 'project.xcworkspace'))
save_schemes(app, ui_tests)
puts PROJECT_PATH
