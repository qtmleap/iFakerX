require 'fileutils'
require 'xcodeproj'

source, destination, test_source = ARGV
abort 'Pass prepared project directory, fresh QA destination and test source file or directory' unless ARGV.length == 3

def test_sources(path)
  return [path] unless File.directory?(path)
  parts = Dir.children(path).select { |name| name.end_with?('.swift') }.sort.map { |name| File.join(path, name) }
  abort 'No Swift test parts found' if parts.empty?
  parts
end

abort 'QA destination already exists' if File.exist?(destination)
FileUtils.cp_r(source, destination)
project_path = File.join(destination, 'iFakerXBeta.xcodeproj')
project = Xcodeproj::Project.open(project_path)
app = project.targets.find { |target| target.name == 'iFakerXBeta' }
abort 'Expected containing app target' unless app
app.copy_files_build_phases.each do |phase|
  phase.dst_subfolder_spec = '13' if phase.name == 'Embed Foundation Extensions'
end
project.targets.each do |target|
  target.build_configurations.each do |configuration|
    configuration.build_settings.merge!({
      'CODE_SIGN_STYLE[sdk=iphonesimulator*]' => 'Manual',
      'CODE_SIGN_IDENTITY[sdk=iphonesimulator*]' => '-',
      'DEVELOPMENT_TEAM[sdk=iphonesimulator*]' => '',
      'CODE_SIGNING_ALLOWED[sdk=iphonesimulator*]' => 'YES',
      'CODE_SIGN_INJECT_BASE_ENTITLEMENTS[sdk=iphonesimulator*]' => 'NO',
      'PROVISIONING_PROFILE_SPECIFIER[sdk=iphonesimulator*]' => ''
    })
  end
end
# The UI tests compare the version shown in the app with the version of their own bundle.
def app_version_settings(app, configuration_name)
  settings = app.build_configurations.find { |configuration| configuration.name == configuration_name }&.build_settings || {}
  %w[MARKETING_VERSION CURRENT_PROJECT_VERSION].to_h do |key|
    value = settings[key].to_s
    abort "Expected a literal #{key} in the containing app #{configuration_name} settings" unless value.match?(/\A\d+(\.\d+)*\z/)
    [key, value]
  end
end

test_target = project.new_target(:ui_test_bundle, 'NativeHostFlowTests', :ios, '16.4')
test_target.add_dependency(app)
File.write(File.join(destination, 'NativeHostFlowTests.swift'), test_sources(test_source).map { |part| File.read(part) }.join("\n"))
reference = project.main_group.new_file('NativeHostFlowTests.swift')
test_target.add_file_references([reference])
test_target.build_configurations.each do |configuration|
  configuration.build_settings.merge!(app_version_settings(app, configuration.name))
  configuration.build_settings.merge!({
    'TEST_TARGET_NAME' => app.name,
    'PRODUCT_NAME' => '$(TARGET_NAME)',
    'PRODUCT_BUNDLE_IDENTIFIER' => 'jp.qleap.ifakerx.FlowUITests',
    'GENERATE_INFOPLIST_FILE' => 'YES',
    'SWIFT_VERSION' => '5.0',
    'TARGETED_DEVICE_FAMILY' => '1,2',
    'CODE_SIGNING_ALLOWED' => 'YES',
    'CODE_SIGN_IDENTITY' => '-',
    'CODE_SIGN_STYLE' => 'Manual',
    'CODE_SIGN_INJECT_BASE_ENTITLEMENTS' => 'NO',
    'DEVELOPMENT_TEAM' => ''
  })
end
scheme = Xcodeproj::XCScheme.new
scheme.add_build_target(app)
scheme.add_build_target(test_target)
scheme.add_test_target(test_target)
scheme.set_launch_target(app)
scheme.save_as(project_path, 'NativeHostFlowTests', true)
project.save
puts project_path
