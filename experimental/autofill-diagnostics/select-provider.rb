require 'json'
require 'xcodeproj'
require 'digest'

project_path, controller_path = ARGV
abort 'Pass exact project and controller paths' unless ARGV.length == 2
controller_path = File.realpath(controller_path)
abort 'Diagnostic controller required' unless controller_path.end_with?('/experimental/autofill-diagnostics/MinimalCredentialProviderViewController.swift')
timeline_path = File.join(File.dirname(controller_path), 'AutoFillTimeline.swift')
abort 'Diagnostic timeline required' unless File.file?(timeline_path)
timeline_path = File.realpath(timeline_path)
sources = [controller_path, timeline_path]
project = Xcodeproj::Project.open(project_path)
provider = project.targets.find { |target| target.name == 'NativeProbeProvider' }
abort 'Pinned provider required' unless provider && provider.build_configurations.all? { |build| build.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] == 'jp.qleap.ifakerx.NativeProbe.Provider' }
others = project.targets.reject { |target| target == provider }
before = others.map { |target| [target.uuid, target.source_build_phase.to_hash] }.to_h
original = provider.source_build_phase.files.map { |file| file.file_ref.path }.sort
abort 'Original controller must be unique' unless original.count('CredentialProviderViewController.swift') == 1
provider.source_build_phase.files.to_a.each(&:remove_from_project)
sources.each do |path|
  reference = project.main_group.new_file(path)
  reference.source_tree = '<absolute>'
  reference.path = path
  provider.source_build_phase.add_file_reference(reference)
end
project.save
reloaded = Xcodeproj::Project.open(project_path)
actual = reloaded.targets.find { |target| target.name == 'NativeProbeProvider' }
abort 'Minimal source phase required' unless actual.source_build_phase.files.map { |file| file.file_ref.path } == sources
after = reloaded.targets.reject { |target| target == actual }.map { |target| [target.uuid, target.source_build_phase.to_hash] }.to_h
abort 'Other source phases changed' unless before == after
puts JSON.generate({ 'providerSources' => sources, 'controllerSha256' => Digest::SHA256.file(controller_path).hexdigest, 'timelineSha256' => Digest::SHA256.file(timeline_path).hexdigest, 'otherSourcePhasesPreserved' => true })
