require 'json'
require 'xcodeproj'

directory, manifest_path = ARGV
abort 'Pass project directory and injection manifest' unless ARGV.length == 2
manifest = JSON.parse(File.read(manifest_path))
config = manifest.fetch('config')
signing = manifest.fetch('signing')
keyboard_name = 'iFakerXKeyboard'
keyboard_id = 'jp.qleap.ifakerx.Keyboard'
abort 'Pinned keyboard identity required' unless config['bundleId'] == 'jp.qleap.ifakerx' && config['teamId'] == '5Q94QJ7G98' && config['minimumOS'] == '17.0'
expected_ids = ['jp.qleap.ifakerx', 'jp.qleap.ifakerx.Extension', keyboard_id]
abort 'Exact three development profiles required' unless signing.fetch('profiles').keys.sort == expected_ids.sort && signing.fetch('certificateSha1').match?(/\A[a-f0-9]{40}\z/)
project_path = File.join(directory, "#{config.fetch('appName')}.xcodeproj")
project_file = File.join(project_path, 'project.pbxproj')
original_plist = Xcodeproj::Plist.read_from_path(project_file)
original_copies = original_plist.fetch('objects').select { |_identifier, value| value['isa'] == 'PBXCopyFilesBuildPhase' }
project = Xcodeproj::Project.open(project_path)
original_copies.each do |identifier, values|
  if values.key?('dstSubfolder')
    abort 'Unsupported original copy phase destination' unless values['dstSubfolder'] == 'PlugIns' && !values.key?('dstSubfolderSpec')
  end
  supported = values.reject { |key, _value| key == 'dstSubfolder' }
  abort 'Original copy phase has unsupported attributes' unless project.objects_by_uuid.fetch(identifier).to_hash == supported
end
names = [config.fetch('appName'), "#{config.fetch('appName')} Extension"]
ui_tests = "#{config.fetch('appName')}UITests"
abort 'Expected exactly the original app Safari and UI test targets' unless project.targets.map(&:name).sort == (names + [ui_tests]).sort
app = project.targets.find { |target| target.name == names.first }
abort 'Unexpected original target types' unless app.product_type == 'com.apple.product-type.application' && project.targets.find { |target| target.name == names.last }.product_type == 'com.apple.product-type.app-extension'
abort 'Existing keyboard group refused' if project.main_group.children.any? { |group| group.display_name == keyboard_name }
# xcodebuild passes the pinned signing by these names, so nothing in the original targets has to change.
project.targets.select { |target| names.include?(target.name) }.each do |target|
  specifier = target.name == names.first ? '$(IFAKERX_APP_PROFILE_SPECIFIER)' : '$(IFAKERX_EXTENSION_PROFILE_SPECIFIER)'
  abort 'Expected Debug and Release original configurations' unless target.build_configurations.map(&:name).sort == %w[Debug Release]
  target.build_configurations.each do |build|
    values = build.build_settings
    abort 'Original target signing must use the IFAKERX settings' unless values['CODE_SIGN_STYLE'] == '$(IFAKERX_CODE_SIGN_STYLE)' &&
      values['CODE_SIGN_IDENTITY'] == '$(IFAKERX_CODE_SIGN_IDENTITY)' && values['DEVELOPMENT_TEAM'] == '$(IFAKERX_DEVELOPMENT_TEAM)' && values['PROVISIONING_PROFILE_SPECIFIER'] == specifier
  end
end

def preserved_state(project, names, variant_ids = nil)
  targets = project.targets.select { |target| names.include?(target.name) }.map do |target|
    [target.name, {
      'settings' => target.build_configurations.map { |build| [build.uuid, build.build_settings] }.to_h,
      'resources' => target.resources_build_phase.to_hash
    }]
  end.to_h
  variants = project.objects.select { |object| object.isa == 'PBXVariantGroup' && (!variant_ids || variant_ids.include?(object.uuid)) }.map do |variant|
    [variant.uuid, { 'group' => variant.to_hash, 'children' => variant.children.map(&:to_hash) }]
  end.to_h
  JSON.parse(JSON.generate({ 'targets' => targets, 'variants' => variants }))
end

def raw_copy_state(plist, identifiers, target_ids)
  objects = plist.fetch('objects')
  phases = identifiers.map { |identifier| [identifier, objects.fetch(identifier)] }.to_h
  files = phases.values.flat_map { |phase| phase.fetch('files') }.uniq.map { |identifier| [identifier, objects.fetch(identifier)] }.to_h
  targets = target_ids.map { |identifier| [identifier, objects.fetch(identifier).fetch('buildPhases').select { |phase| identifiers.include?(phase) }] }.to_h
  { 'phases' => phases, 'files' => files, 'targets' => targets }
end

before = preserved_state(project, names)
original_target_ids = project.targets.map(&:uuid)
copy_state = raw_copy_state(original_plist, original_copies.keys, original_target_ids)
keyboard = project.new_target(:app_extension, keyboard_name, :ios, config.fetch('minimumOS'))
group = project.main_group.new_group(keyboard_name, keyboard_name)
%w[ProfileDataset.swift AliasSelection.swift KeyboardAliasPresenter.swift KeyboardEnvironment.swift KeyboardViewController.swift].each do |filename|
  keyboard.add_file_references([group.new_file(filename)])
end
%w[Info.plist Keyboard.entitlements].each { |filename| group.new_file(filename) }
privacy = group.new_file('PrivacyInfo.xcprivacy')
keyboard.resources_build_phase.add_file_reference(privacy)
data = group.new_file('KeyboardData')
data.last_known_file_type = 'folder'
keyboard.resources_build_phase.add_file_reference(data)
localization = group.new_variant_group('Localizable.strings')
%w[en ja].each do |language|
  reference = localization.new_file("#{language}.lproj/Localizable.strings")
  reference.name = language
end
keyboard.resources_build_phase.add_file_reference(localization)
keyboard.build_configurations.each do |build|
  build.build_settings.merge!({
    'PRODUCT_NAME' => keyboard_name,
    'PRODUCT_BUNDLE_IDENTIFIER' => keyboard_id,
    'INFOPLIST_FILE' => "#{keyboard_name}/Info.plist",
    'GENERATE_INFOPLIST_FILE' => 'NO',
    'CODE_SIGN_ENTITLEMENTS' => "#{keyboard_name}/Keyboard.entitlements",
    'CODE_SIGN_STYLE' => 'Manual',
    'CODE_SIGN_IDENTITY' => signing.fetch('certificateSha1'),
    'PROVISIONING_PROFILE_SPECIFIER' => signing.fetch('profiles').fetch(keyboard_id),
    'DEVELOPMENT_TEAM' => config.fetch('teamId'),
    'CURRENT_PROJECT_VERSION' => config.fetch('build'),
    'MARKETING_VERSION' => config.fetch('version'),
    'IPHONEOS_DEPLOYMENT_TARGET' => config.fetch('minimumOS'),
    'APPLICATION_EXTENSION_API_ONLY' => 'YES',
    'ENABLE_DEBUG_DYLIB' => 'NO',
    'SWIFT_VERSION' => '5.0',
    'SWIFT_ACTIVE_COMPILATION_CONDITIONS' => '$(inherited) $(IFAKERX_FLAVOR_CONDITIONS)',
    'SKIP_INSTALL' => 'YES',
    'TARGETED_DEVICE_FAMILY' => '1,2',
    'LD_RUNPATH_SEARCH_PATHS' => ['$(inherited)', '@executable_path/Frameworks', '@executable_path/../../Frameworks']
  })
end
app.add_dependency(keyboard)
embed = app.new_copy_files_build_phase('Embed Keyboard Extension')
embed.dst_subfolder_spec = '13'
embed.add_file_reference(keyboard.product_reference, true).settings = { 'ATTRIBUTES' => ['RemoveHeadersOnCopy'] }
abort 'Original native target state changed during injection' unless preserved_state(project, names, before['variants'].keys) == before
project.save
serialized = File.read(project_file)
original_copies.each do |identifier, values|
  next unless values.key?('dstSubfolder')
  anchor = /^\t\t#{Regexp.escape(identifier)} \/\* [^\n]* \*\/ = \{\n\t\t\tisa = PBXCopyFilesBuildPhase;\n/
  abort 'Unsupported serialized original copy phase' unless serialized.scan(anchor).length == 1
  serialized = serialized.sub(anchor) { |block| "#{block}\t\t\tdstSubfolder = PlugIns;\n" }
end
File.write(project_file, serialized)
restored_plist = Xcodeproj::Plist.read_from_path(project_file)
abort 'Original copy phases changed during serialization' unless raw_copy_state(restored_plist, original_copies.keys, original_target_ids) == copy_state
reopened = Xcodeproj::Project.open(project_path)
after = preserved_state(reopened, names)
after['variants'].select! { |identifier, _value| before['variants'].key?(identifier) }
abort 'Original native target state changed during serialization' unless after == before
puts JSON.generate({ target: keyboard_name, bundleId: keyboard_id, preservedOriginalTargets: names })
