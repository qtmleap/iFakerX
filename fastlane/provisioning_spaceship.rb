require 'spaceship'
require File.expand_path('provisioning.rb', __dir__)

module IfakerxProvisioning
  class SingleShotProvisioningClient < Spaceship::ConnectAPI::Provisioning::Client
    def post(url_or_path, body)
      response = request(:post) do |req|
        req.url(url_or_path)
        req.body = body.to_json
        req.headers['Content-Type'] = 'application/json'
      end
      raise Failure, "Create request failed with status #{response.status}" unless (200...300).cover?(response.status)
      handle_response(response)
    end

    private

    # Newer Spaceship passes `resend:` (and may pass a fifth argument). Both are ignored: a create is sent once.
    def send_request(method, url_or_path, params, headers, _resend = nil, **, &block)
      response = @client.send(method, url_or_path, params, headers, &block)
      handle_error(response)
      response
    end
  end

  class SpaceshipClient
    attr_reader :writer

    def self.authenticate!(environment = ENV)
      transport_settings = %w[SPACESHIP_DEBUG SPACESHIP_PROXY SPACESHIP_PROXY_SSL_VERIFY_NONE]
      if transport_settings.any? { |name| environment.key?(name) || ENV.key?(name) }
        raise Failure, 'Custom Spaceship transport settings are not permitted'
      end
      IfakerxRelease.validate_credentials!(environment)
      token = Spaceship::ConnectAPI::Token.create(
        key_id: environment.fetch('ASC_KEY_ID'), issuer_id: environment.fetch('ASC_ISSUER_ID'),
        filepath: File.expand_path(environment.fetch('ASC_FILE_PATH'), IfakerxRelease::ROOT)
      )
      Spaceship::ConnectAPI.token = token
      new(token)
    rescue Failure, ArgumentError
      raise
    rescue StandardError
      raise Failure, 'API key authentication failed'
    end

    def initialize(token)
      @writer = SingleShotProvisioningClient.new(token: token)
    end

    def certificate(id)
      value = Spaceship::ConnectAPI::Certificate.get(certificate_id: id)
      value && { type: value.certificate_type, serial: value.serial_number, content: value.certificate_content }
    end

    def bundle_ids
      Spaceship::ConnectAPI::BundleId.all.map { |item| { id: item.id, identifier: item.identifier, name: item.name, platform: item.platform } }
    end

    def profiles
      Spaceship::ConnectAPI::Profile.all(includes: 'bundleId,certificates').map do |item|
        { id: item.id, name: item.name, uuid: item.uuid, state: item.profile_state, type: item.profile_type,
          expiration: item.expiration_date && Time.parse(item.expiration_date), content: item.profile_content,
          bundle_id_id: item.bundle_id&.id, certificate_ids: (item.certificates || []).map(&:id) }
      end
    end

    def create_bundle_id(name:, identifier:)
      Spaceship::ConnectAPI::BundleId.create(client: @writer, name: name, platform: 'IOS', identifier: identifier)
    end

    def create_profile(name:, bundle_id_id:, certificate_id:)
      Spaceship::ConnectAPI::Profile.create(client: @writer, name: name, profile_type: PROFILE_TYPE, bundle_id_id: bundle_id_id, certificate_ids: [certificate_id])
    end
  end
end

